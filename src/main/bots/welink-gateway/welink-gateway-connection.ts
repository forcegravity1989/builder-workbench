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

import { gatewayEvent, nextGatewayEventId } from './welink-diagnostics'
export type { WelinkGatewayStatus }

export type WelinkInvoke = {
  traceId?: string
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
  private readonly connection = nextGatewayEventId()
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
    gatewayEvent('connection', { connection: this.connection, state: status.state })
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
      const fail = (reason: string): void => {
        clearTimeout(timeout)
        this.setStatus({ state: 'closed', reason })
        reject(new Error(reason))
        ws.terminate()
      }
      const timeoutMs = this.options.connectTimeoutMs ?? 10_000
      const timeout = setTimeout(() => {
        if (this.ws === ws) {
          fail(`WeLink gateway registration timed out (${timeoutMs}ms)`)
        }
      }, timeoutMs)

      ws.on('open', () => {
        if (this.ws === ws) {
          this.sendRaw(
            buildRegisterMessage({
              deviceName: this.options.deviceName,
              toolType: this.options.toolType,
              toolVersion: this.options.toolVersion
            })
          )
        }
      })
      ws.on('message', (data: Buffer) => {
        if (this.ws !== ws) {
          return
        }
        const message = parseGatewayMessage(data.toString())
        if (this.status.state === 'connecting') {
          if (message?.type === 'register_ok') {
            clearTimeout(timeout)
            this.setStatus({ state: 'open' })
            this.startHeartbeat()
            resolve()
          } else if (message?.type === 'register_rejected') {
            if (message.reason === 'duplicate_connection') {
              this.scheduleReconnect(DUPLICATE_CONNECTION_RETRY_MS)
            }
            fail(typeof message.reason === 'string' ? message.reason : 'register rejected')
          }
        } else if (this.isOpen && message?.type === 'invoke') {
          const action = message.action
          gatewayEvent('invoke', {
            connection: this.connection,
            action: action === 'chat' || action === 'create_session' ? action : 'other'
          })
          this.options.onInvoke(message)
        }
      })
      ws.on('error', (error: Error) => {
        if (this.ws === ws && this.status.state !== 'closed') {
          fail(error.message)
        }
      })
      ws.on('close', (code: number, reason: Buffer) => {
        clearTimeout(timeout)
        const reasonText = reason.toString() || `code ${code}`
        reject(new Error(reasonText))
        if (this.ws !== ws) {
          return
        }
        this.ws = null
        this.stopHeartbeat()
        if (this.status.state !== 'closed') {
          this.setStatus({ state: 'closed', reason: reasonText })
        }
        if (code !== 4409) {
          this.scheduleReconnect()
        }
      })
    }).catch((error: unknown) => {
      // A synchronous WebSocket constructor rejection has no close event to schedule a retry.
      if (!this.ws && !this.shuttingDown && this.status.state === 'connecting') {
        this.setStatus({ state: 'closed' })
        this.scheduleReconnect()
      }
      throw error
    })
  }

  send(message: unknown): boolean {
    return this.isOpen && this.sendRaw(message)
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
    const delay = this.options.heartbeatIntervalMs ?? 30_000
    const heartbeat = () => {
      this.heartbeatTimer = this.sendRaw(buildHeartbeat()) ? setTimeout(heartbeat, delay) : null
    }
    this.heartbeatTimer = setTimeout(heartbeat, delay)
  }

  private stopHeartbeat(): void {
    if (this.heartbeatTimer) {
      clearTimeout(this.heartbeatTimer)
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

function parseGatewayMessage(raw: string): (WelinkInvoke & { type?: string }) | null {
  try {
    const message: unknown = JSON.parse(raw)
    return message !== null && typeof message === 'object' ? message : null
  } catch {
    return null
  }
}
