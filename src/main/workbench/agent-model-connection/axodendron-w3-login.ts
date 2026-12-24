import { randomUUID } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import { session, type CookiesSetDetails, type Session } from 'electron'
import {
  AXODENDRON_BASE,
  AXODENDRON_COOKIE_NAME,
  AXODENDRON_COOKIE_URL
} from './axodendron-constants'
import {
  configureAxodendronSession,
  createAxodendronWindow,
  isAxodendronSignInNavigation
} from './axodendron-login-window'
import { mapAxodendronSessionCookie } from './axodendron-login-cookie'

export { mapAxodendronSessionCookie } from './axodendron-login-cookie'

const LOGIN_URL = `${AXODENDRON_BASE}/login`
const COOKIE_URL = AXODENDRON_COOKIE_URL
const COOKIE_NAME = AXODENDRON_COOKIE_NAME
const BUTTON_WORLD = 1206
const LOGIN_DEADLINE_MS = 35_000

export type AxodendronLoginIdentity = { id: string; username: string }
export type AxodendronLoginCookie = CookiesSetDetails
export type AxodendronLoginCandidate = {
  identity: AxodendronLoginIdentity
  cookie: AxodendronLoginCookie
}
export type AxodendronLinkResult =
  | 'signed-in'
  | 'unavailable'
  | 'identity-unconfirmed'
  | 'session-missing'
  | 'timeout'
  | 'cancelled'
  | 'chrome-not-found'
  | 'chrome-sso-failed'
  | 'certificate-rejected'
  | 'rollback-failed'

type AttemptResult =
  | ({ kind: 'verified' } & AxodendronLoginCandidate)
  | { kind: Exclude<AxodendronLinkResult, 'signed-in'> }

function clickOfficialW3Button(url: string): boolean {
  if (location.href !== url) {
    return false
  }
  const candidates = [...document.querySelectorAll('button, [role="button"]')].filter(
    (button): button is HTMLElement =>
      button instanceof HTMLElement &&
      (button.innerText || button.textContent || '')
        .replace(/\s/g, '')
        .includes('使用华为W3登录') &&
      !button.matches(':disabled, [aria-disabled="true"]') &&
      button.getClientRects().length > 0 &&
      getComputedStyle(button).visibility === 'visible'
  )
  if (candidates.length !== 1) {
    return false
  }
  candidates[0].click()
  return true
}

async function captureAxodendronSession(source: Session): Promise<CookiesSetDetails | undefined> {
  const candidates = await source.cookies.get({ url: COOKIE_URL, name: COOKIE_NAME })
  const [cookie] = candidates
  if (candidates.length !== 1 || !cookie.hostOnly) {
    return undefined
  }
  // The official Axodendron session alone may persist. W3 authentication stays in the temporary session.
  return mapAxodendronSessionCookie(cookie)
}

export async function removeLinkedAxodendronSession(destination: Session): Promise<void> {
  await destination.cookies.set({
    url: COOKIE_URL,
    name: COOKIE_NAME,
    value: '',
    path: '/axodendron',
    secure: true,
    httpOnly: true,
    expirationDate: 1
  })
}

export async function runAxodendronW3Login(options: {
  signal: AbortSignal
  readIdentity(
    partition: Session,
    signal: AbortSignal
  ): Promise<AxodendronLoginIdentity | undefined>
  confirmIdentity(
    partition: Session,
    identity: AxodendronLoginIdentity,
    signal: AbortSignal
  ): Promise<boolean>
}): Promise<AttemptResult> {
  const timeout = AbortSignal.timeout(LOGIN_DEADLINE_MS)
  const signal = AbortSignal.any([options.signal, timeout])
  if (signal.aborted) {
    return { kind: 'cancelled' }
  }
  const partition = session.fromPartition(`monica-axodendron-login-${randomUUID()}`, {
    cache: false
  })
  configureAxodendronSession(partition)
  const login = createAxodendronWindow(partition, '建木账户', isAxodendronSignInNavigation, false)
  const close = () => {
    if (!login.isDestroyed()) {
      login.destroy()
    }
  }
  signal.addEventListener('abort', close, { once: true })
  try {
    await login.loadURL(LOGIN_URL)
    while (login.webContents.getURL() === LOGIN_URL) {
      signal.throwIfAborted()
      const clicked: unknown = await login.webContents.executeJavaScriptInIsolatedWorld(
        BUTTON_WORLD,
        [{ code: `(${clickOfficialW3Button.toString()})(${JSON.stringify(LOGIN_URL)})` }],
        true
      )
      if (clicked === true) {
        break
      }
      await wait(350, undefined, { signal })
    }
    while (!login.isDestroyed()) {
      signal.throwIfAborted()
      const identity = await options.readIdentity(partition, signal)
      if (identity) {
        if (!(await options.confirmIdentity(partition, identity, signal))) {
          signal.throwIfAborted()
          return { kind: 'identity-unconfirmed' }
        }
        const cookie = await captureAxodendronSession(partition)
        signal.throwIfAborted()
        return cookie ? { kind: 'verified', identity, cookie } : { kind: 'session-missing' }
      }
      await wait(1000, undefined, { signal })
    }
    return { kind: 'cancelled' }
  } catch {
    return {
      kind: options.signal.aborted ? 'cancelled' : timeout.aborted ? 'timeout' : 'unavailable'
    }
  } finally {
    signal.removeEventListener('abort', close)
    close()
    await partition.clearStorageData().catch(() => undefined)
  }
}
