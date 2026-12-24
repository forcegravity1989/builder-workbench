import { BrowserWindow, type Session } from 'electron'
import { showWindowWithoutStealingFocus } from '../../window/activation/foreground-activation-policy'
import { AXODENDRON_BASE, AXODENDRON_HOST } from './axodendron-constants'

export { AXODENDRON_BASE, AXODENDRON_HOST } from './axodendron-constants'
const ORIGIN = new URL(AXODENDRON_BASE).origin
const W3_SIGN_IN_ORIGINS = new Set(['https://uniportal.huawei.com', 'https://login.huawei.com'])

export function isAxodendronUrl(target: URL): boolean {
  return (
    target.origin === ORIGIN &&
    !target.username &&
    !target.password &&
    (target.pathname === '/axodendron' || target.pathname.startsWith('/axodendron/'))
  )
}

export function isAxodendronSignInNavigation(url: string): boolean {
  if (!URL.canParse(url)) {
    return false
  }
  const target = new URL(url)
  return (
    target.protocol === 'https:' &&
    !target.username &&
    !target.password &&
    (isAxodendronUrl(target) || W3_SIGN_IN_ORIGINS.has(target.origin))
  )
}

export function configureAxodendronSession(partition: Session): void {
  // Only the existing Axodendron gateway exception applies; the authentication hosts keep default TLS.
  partition.setCertificateVerifyProc((request, callback) => {
    callback(request.hostname === AXODENDRON_HOST ? 0 : -3)
  })
  partition.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
  partition.setPermissionCheckHandler(() => false)
}

export function bindAxodendronLoginWindowCancellation(
  window: BrowserWindow,
  signal: AbortSignal,
  closeRequest: AbortController
): () => void {
  const destroy = () => {
    if (!window.isDestroyed()) {
      window.destroy()
    }
  }
  const closeOnAbort = () => queueMicrotask(destroy)
  const cancelOnClosed = () => {
    if (!signal.aborted) {
      closeRequest.abort()
    }
  }
  signal.addEventListener('abort', closeOnAbort, { once: true })
  window.once('close', (event) => {
    if (!signal.aborted) {
      // loadURL can reject before 'closed'; record cancellation before teardown.
      event.preventDefault()
      closeRequest.abort()
    }
  })
  window.once('closed', cancelOnClosed)
  if (signal.aborted) {
    closeOnAbort()
  }

  return () => {
    signal.removeEventListener('abort', closeOnAbort)
    if (!window.isDestroyed()) {
      window.removeListener('closed', cancelOnClosed)
      destroy()
    }
  }
}

export function createAxodendronWindow(
  partition: Session,
  title: string,
  allows: (url: string) => boolean,
  visible = true
): BrowserWindow {
  const accountWindow = new BrowserWindow({
    show: false,
    width: 1000,
    height: 720,
    title,
    webPreferences: {
      session: partition,
      nodeIntegration: false,
      sandbox: true,
      contextIsolation: true
    }
  })
  accountWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  const guardNavigation = (event: Electron.Event, url: string): void => {
    if (!allows(url)) {
      event.preventDefault()
    }
  }
  accountWindow.webContents.on('will-navigate', guardNavigation)
  accountWindow.webContents.on('will-redirect', guardNavigation)
  if (visible) {
    accountWindow.once('ready-to-show', () => showWindowWithoutStealingFocus(accountWindow))
  }
  return accountWindow
}
