// One bot's WebSocket to the WeLink AI gateway: connect with its AK/SK subprotocol, register,
// heartbeat, reconnect on drops, and hand parsed invokes up. Ported from the welink-claude-bridge
// gateway; the session logic that drove Claude there is replaced by the BW bot driver.
import { WebSocket } from 'ws'
import type { WelinkGatewayStatus } from '../../../shared/workbench/welink-project-bot'
import {
  buildAuthSubprotocol,
  buildHeartbeat,
  buildRegisterMessage,
  WELINK_GATEWAY_URL
} from './welink-protocol'

export type { WelinkGatewayStatus }

export type WelinkInvoke = {
  action?: string
  welinkSessionId?: string
  payload?: Record<string, unknown>
  reason?: string
}

export type WelinkGatewayConnectionOptions = {
  ak: string
  sk: string
  deviceName: string
  toolType: string
  toolVersion: string
  url?: string
  heartbeatIntervalMs?: number
  reconnectIntervalMs?: number
  connectTimeoutMs?: number
  /** Injected in tests; the real gateway talks to the WeLink endpoint over `ws`. */
  webSocketCtor?: typeof WebSocket
  onInvoke: (invoke: WelinkInvoke) => void
  onStatusChange?: (status: WelinkGatewayStatus) => void
}

/** The gateway rejects a second connection for one assistant; the bridge's field-proven wait. */
const DUPLICATE_CONNECTION_RETRY_MS = 30_000

export class WelinkGatewayConnection {
  private ws: WebSocket | null = null
  private heartbeatTimer: NodeJS.Timeout | null = null
  private reconnectTimer: NodeJS.Timeout | null = null
  private shuttingDown = false
  private status: WelinkGatewayStatus = { state: 'closed' }
  private readonly ctor: typeof WebSocket

  constructor(private readonly options: WelinkGatewayConnectionOptions) {
    this.ctor = options.webSocketCtor ?? WebSocket
  }

  get currentStatus(): WelinkGatewayStatus {
    return this.status
  }

  get isOpen(): boolean {
    return this.status.state === 'open'
  }

  private setStatus(status: WelinkGatewayStatus): void {
    this.status = status
    this.options.onStatusChange?.(status)
  }

  async connect(): Promise<void> {
    if (this.isOpen || this.status.state === 'connecting') {
      return
    }
    this.shuttingDown = false
    this.setStatus({ state: 'connecting' })
    const subprotocol = buildAuthSubprotocol(this.options.ak, this.options.sk)
    await new Promise<void>((resolve, reject) => {
      const ws = subprotocol
        ? new this.ctor(this.options.url ?? WELINK_GATEWAY_URL, [subprotocol])
        : new this.ctor(this.options.url ?? WELINK_GATEWAY_URL)
      this.ws = ws
      const timeout = setTimeout(() => {
        const message = `WeLink gateway connect timed out (${this.options.connectTimeoutMs ?? 10_000}ms)`
        ws.close()
        reject(new Error(message))
      }, this.options.connectTimeoutMs ?? 10_000)

      ws.on('open', () => {
        clearTimeout(timeout)
        this.sendRaw(
          buildRegisterMessage({
            deviceName: this.options.deviceName,
            toolType: this.options.toolType,
            toolVersion: this.options.toolVersion
          })
        )
        resolve()
      })
      ws.on('message', (data: Buffer) => this.onMessage(data.toString()))
      ws.on('error', (error: Error) => {
        clearTimeout(timeout)
        this.setStatus({ state: 'closed', reason: error.message })
        reject(error)
      })
      ws.on('close', (code: number, reason: Buffer) => {
        clearTimeout(timeout)
        this.stopHeartbeat()
        const reasonText = reason?.toString() || `code ${code}`
        if (this.status.state !== 'closed') {
          this.setStatus({ state: 'closed', reason: reasonText })
        }
        if (!this.shuttingDown && code !== 4409) {
          this.scheduleReconnect()
        }
      })
    })
  }

  private onMessage(raw: string): void {
    let message: WelinkInvoke & { type?: string }
    try {
      message = JSON.parse(raw) as WelinkInvoke & { type?: string }
    } catch {
      return
    }
    switch (message.type) {
      case 'register_ok':
        this.setStatus({ state: 'open' })
        this.startHeartbeat()
        break
      case 'register_rejected':
        this.setStatus({ state: 'closed', reason: message.reason ?? 'register rejected' })
        if (message.reason === 'duplicate_connection') {
          // Another host holds this assistant; try again on the bridge's proven delay.
          this.scheduleReconnect(DUPLICATE_CONNECTION_RETRY_MS)
        }
        break
      case 'invoke':
        this.options.onInvoke(message)
        break
      default:
        break
    }
  }

  send(message: unknown): boolean {
    return this.sendRaw(message)
  }

  private sendRaw(message: unknown): boolean {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(message))
      return true
    }
    return false
  }

  private startHeartbeat(): void {
    this.stopHeartbeat()
    this.heartbeatTimer = setInterval(
      () => this.sendRaw(buildHeartbeat()),
      this.options.heartbeatIntervalMs ?? 30_000
    )
  }

  private stopHeartbeat(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer)
      this.heartbeatTimer = null
    }
  }

  private scheduleReconnect(delayMs: number = this.options.reconnectIntervalMs ?? 3_000): void {
    if (this.reconnectTimer || this.shuttingDown) {
      return
    }
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null
      this.connect().catch(() => {
        // The close handler schedules the next attempt.
      })
    }, delayMs)
  }

  disconnect(): void {
    this.shuttingDown = true
    this.stopHeartbeat()
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }
    if (this.ws) {
      this.ws.close(1000, 'Workbench closing')
      this.ws = null
    }
    this.setStatus({ state: 'closed' })
  }
}
