import { randomUUID } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import { session, type CookiesSetDetails, type Session } from 'electron'
import {
  AXODENDRON_BASE,
  AXODENDRON_HOST,
  configureAxodendronSession,
  createAxodendronWindow,
  isAxodendronSignInNavigation
} from './axodendron-login-window'

const LOGIN_URL = `${AXODENDRON_BASE}/login`
const COOKIE_URL = `${AXODENDRON_BASE}/`
const COOKIE_NAME = 'axodendron_session'
const BUTTON_WORLD = 1206
const LOGIN_DEADLINE_MS = 35_000

type AttemptIdentity = { id: string; username: string }
export type AxodendronLinkResult =
  | 'signed-in'
  | 'unavailable'
  | 'identity-unconfirmed'
  | 'timeout'
  | 'cancelled'

type AttemptResult =
  | { kind: 'verified'; identity: AttemptIdentity; cookie: CookiesSetDetails }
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

async function captureJianmuSession(source: Session): Promise<CookiesSetDetails | undefined> {
  const candidates = await source.cookies.get({ url: COOKIE_URL, name: COOKIE_NAME })
  const [cookie] = candidates
  if (
    candidates.length !== 1 ||
    !cookie.hostOnly ||
    cookie.domain !== AXODENDRON_HOST ||
    cookie.path !== '/axodendron' ||
    !cookie.secure ||
    !cookie.httpOnly ||
    cookie.session ||
    typeof cookie.expirationDate !== 'number' ||
    !Number.isFinite(cookie.expirationDate) ||
    cookie.expirationDate <= Date.now() / 1000
  ) {
    return undefined
  }
  // The official Jianmu session alone may persist. W3 authentication stays in the in-memory window.
  return {
    url: COOKIE_URL,
    name: COOKIE_NAME,
    value: cookie.value,
    path: cookie.path,
    secure: true,
    httpOnly: true,
    sameSite: cookie.sameSite,
    expirationDate: cookie.expirationDate
  }
}

export async function removeLinkedJianmuSession(destination: Session): Promise<void> {
  await destination.cookies.remove(COOKIE_URL, COOKIE_NAME)
}

export async function runAxodendronW3Login(options: {
  signal: AbortSignal
  readIdentity(partition: Session, signal: AbortSignal): Promise<AttemptIdentity | undefined>
  confirmIdentity(
    partition: Session,
    identity: AttemptIdentity,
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
        const cookie = await captureJianmuSession(partition)
        signal.throwIfAborted()
        return cookie ? { kind: 'verified', identity, cookie } : { kind: 'unavailable' }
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
