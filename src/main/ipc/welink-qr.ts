import { ipcMain, net, type WebContents } from 'electron'
import { networkInterfaces } from 'node:os'
import type { WelinkQrResult } from '../../shared/workbench/welink-project-bot'

const base = 'https://api.inner.welink.huawei.com/assistant-api/nologin/we-crew/im-register'
const valid = (v: unknown): v is string => typeof v === 'string' && !!v.trim()

// One short-lived authorization per window. Only the image and confirmed pair cross IPC.
class Registration {
  private controller = new AbortController()
  private code = ''
  private token = ''
  private pending?: Promise<WelinkQrResult>
  private lifetime = setTimeout(() => this.stop(), 180000)
  constructor(
    readonly id: string,
    private owner: WebContents
  ) {
    owner.once('destroyed', this.stop)
    owner.once('did-start-navigation', this.stop)
  }
  stop = (): void => {
    clearTimeout(this.lifetime)
    this.controller.abort()
    this.owner.off('destroyed', this.stop)
    this.owner.off('did-start-navigation', this.stop)
    if (sessions.get(this.owner) === this) {
      sessions.delete(this.owner)
    }
  }
  run(): Promise<WelinkQrResult> {
    this.pending ??= this.request().then((result) => {
      this.pending = undefined
      if (result.state !== 'waiting' && result.state !== 'scanned') {
        this.stop()
      }
      return result
    })
    return this.pending
  }
  private async request(): Promise<WelinkQrResult> {
    const timeout = AbortSignal.timeout(12000)
    const signal = AbortSignal.any([timeout, this.controller.signal])
    try {
      const creating = !this.code
      const mac = creating
        ? Object.values(networkInterfaces())
            .flat()
            .find((i) => i?.family === 'IPv4' && !i.internal && i.mac !== '00:00:00:00:00:00')
            ?.mac.toUpperCase()
        : undefined
      if (creating && !mac) {
        return { state: 'failed' }
      }
      const response = await net.fetch(
        creating ? `${base}/qrcode` : `${base}/qrcode-detail/${encodeURIComponent(this.code)}`,
        {
          signal,
          redirect: 'error',
          credentials: 'omit',
          cache: 'no-store',
          ...(creating
            ? {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ channel: 'codeagent', mac })
              }
            : { method: 'GET', headers: { qrcodeToken: this.token } })
        }
      )
      // Keep service rejection distinct from connectivity failures without exposing response bodies.
      if (creating && [400, 401, 403].includes(response.status)) {
        return { state: 'rejected' }
      }
      if (!response.ok) {
        return { state: 'failed' }
      }
      const { code, data } = await response.json()
      signal.throwIfAborted()
      if (String(code) !== '200' || !data) {
        return { state: 'failed' }
      }
      if ([true, 1, '1', 'true'].includes(data.expired)) {
        return { state: 'expired' }
      }
      if (creating) {
        if (!valid(data.qrcode) || !valid(data.accessToken) || !valid(data.weUrl)) {
          return { state: 'failed' }
        }
        this.code = data.qrcode
        this.token = data.accessToken
        const { default: qr } = await import('qrcode')
        const image = await qr.toDataURL(data.weUrl, { scale: 6, margin: 4 })
        signal.throwIfAborted()
        return { state: 'waiting', image }
      }
      switch (data.status) {
        case 0:
          return { state: 'waiting' }
        case 1:
          return { state: 'scanned' }
        case 2:
          if (valid(data.ak) && valid(data.sk)) {
            return { state: 'confirmed', ak: data.ak, sk: data.sk }
          }
          return { state: 'failed' }
        case 3:
          return { state: 'cancelled' }
        default:
          return { state: 'failed' }
      }
    } catch {
      return { state: timeout.aborted ? 'timeout' : signal.aborted ? 'expired' : 'failed' }
    }
  }
}
const sessions = new Map<WebContents, Registration>()
export function registerWelinkQr(): void {
  ipcMain.handle(
    'welinkProjectBot:qr',
    ({ sender, senderFrame }, action, id): Promise<WelinkQrResult> | WelinkQrResult => {
      if (senderFrame !== sender.mainFrame || !valid(id)) {
        return { state: 'failed' }
      }
      let session = sessions.get(sender)
      if (action === 'start' && session?.id !== id) {
        session?.stop()
        session = new Registration(id, sender)
        sessions.set(sender, session)
      }
      if (!session || id !== session.id) {
        return { state: 'expired' }
      }
      if (action === 'stop') {
        session.stop()
        return { state: 'cancelled' }
      }
      return action === 'start' || action === 'poll' ? session.run() : { state: 'failed' }
    }
  )
}
