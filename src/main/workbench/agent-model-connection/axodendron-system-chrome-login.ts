import { parseW3AccountResponse } from '../../w3-account/w3-account-identity'
import type { W3AccountConfig } from '../../w3-account/w3-account-config'
import {
  runWithSystemChromeCdp,
  W3_SOURCE_NAV_POLL_MS,
  W3_SOURCE_NAV_STABLE_ROUNDS,
  W3_SOURCE_NAV_TIMEOUT_MS,
  W3_SOURCE_SSO_TARGET,
  W3_SOURCE_WARMUP_MS,
  type W3ChromeSourceDeps,
  type W3CdpClient
} from '../../w3-account/w3-system-chrome-session-source'
import { AXODENDRON_BASE } from './axodendron-constants'
import { mapAxodendronSessionCookie } from './axodendron-login-cookie'
import type { AxodendronLoginCandidate, AxodendronLoginIdentity } from './axodendron-w3-login'

const AXODENDRON_ORIGIN = new URL(AXODENDRON_BASE).origin
const AXODENDRON_LOGIN_URL = `${AXODENDRON_BASE}/login`
const AXODENDRON_COOKIE_URL = `${AXODENDRON_BASE}/`
const AXODENDRON_IDENTITY_URL = `${AXODENDRON_BASE}/api/auth/me`
const W3_LOGIN_PAGE_MARKER = 'login.huawei.com/login1'
const CHROME_LOGIN_DEADLINE_MS = 120_000
const AXODENDRON_PAGE_TIMEOUT_MS = 20_000
const AXODENDRON_LOGIN_TIMEOUT_MS = 45_000

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export type AxodendronChromeLoginFailure =
  | 'chrome-not-found'
  | 'chrome-sso-failed'
  | 'proxy-auth-failed'
  | 'certificate-rejected'
  | 'session-missing'
  | 'identity-unconfirmed'
  | 'timeout'
  | 'cancelled'
  | 'unavailable'

export type AxodendronChromeLoginResult =
  | { kind: 'verified'; candidate: AxodendronLoginCandidate; w3Subject: string }
  | { kind: AxodendronChromeLoginFailure }

export function isAllowedAxodendronCertificateUrl(requestUrl: string): boolean {
  try {
    const url = new URL(requestUrl)
    return (
      url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      url.origin === AXODENDRON_ORIGIN
    )
  } catch {
    return false
  }
}

export function installAxodendronCertificateHandling(
  client: W3CdpClient,
  onRejected: () => void
): () => void {
  return client.on('Security.certificateError', (params) => {
    const eventId = params.eventId
    if (typeof eventId !== 'number') {
      return
    }
    const allowed =
      typeof params.requestURL === 'string' && isAllowedAxodendronCertificateUrl(params.requestURL)
    void client
      .send('Security.handleCertificateError', {
        eventId,
        action: allowed ? 'continue' : 'cancel'
      })
      .catch(() => {
        if (allowed) {
          onRejected()
        }
      })
  })
}

async function evaluate<T>(
  client: W3CdpClient,
  expression: string,
  parseValue: (value: unknown) => T
): Promise<T> {
  const evaluated = await client.send('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true
  })
  if (evaluated.exceptionDetails) {
    throw new Error('page evaluation failed')
  }
  const remoteResult = evaluated.result
  const value = isRecord(remoteResult) ? remoteResult.value : undefined
  return parseValue(value)
}

async function readLocation(client: W3CdpClient): Promise<string> {
  return evaluate(client, 'location.href', (value) => (typeof value === 'string' ? value : ''))
}

async function navigateToStableLocation(
  deps: W3ChromeSourceDeps,
  client: W3CdpClient,
  url: string,
  timeoutMs: number,
  matches: (location: string) => boolean
): Promise<string | undefined> {
  await client.send('Page.navigate', { url })
  const deadline = deps.now() + timeoutMs
  let previous = ''
  let stable = 0
  while (deps.now() < deadline) {
    if (deps.signal?.aborted) {
      throw new DOMException('aborted', 'AbortError')
    }
    await deps.sleep(W3_SOURCE_NAV_POLL_MS, deps.signal)
    let location = ''
    try {
      location = await readLocation(client)
    } catch {
      // Cross-origin redirects can replace the execution context between polls.
    }
    if (location && location === previous && matches(location)) {
      stable += 1
      if (stable >= W3_SOURCE_NAV_STABLE_ROUNDS) {
        return location
      }
    } else {
      previous = location
      stable = 0
    }
  }
  return undefined
}

async function readW3Subject(
  client: W3CdpClient,
  config: W3AccountConfig
): Promise<string | undefined> {
  if (config.accountApiOrigin !== 'https://w3.huawei.com') {
    return undefined
  }
  const response = await evaluate(
    client,
    `(async()=>{try{const r=await fetch(${JSON.stringify(config.accountApiUrl)},{credentials:'include',cache:'no-store',redirect:'manual'});return {status:r.status,body:await r.text()}}catch{return {status:0,body:''}}})()`,
    (value) =>
      isRecord(value)
        ? {
            status: typeof value.status === 'number' ? value.status : 0,
            body: typeof value.body === 'string' ? value.body : ''
          }
        : { status: 0, body: '' }
  )
  const result = parseW3AccountResponse(response.status, response.body)
  return result.state === 'authenticated' ? result.subject : undefined
}

function clickOfficialW3Button(): boolean {
  const label = '\u4f7f\u7528\u534e\u4e3aW3\u767b\u5f55'
  const candidates = [...document.querySelectorAll('button, [role="button"]')].filter(
    (button): button is HTMLElement =>
      button instanceof HTMLElement &&
      (button.innerText || button.textContent || '').replace(/\s/g, '') === label &&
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

async function waitForOfficialLoginButton(
  deps: W3ChromeSourceDeps,
  client: W3CdpClient
): Promise<boolean> {
  const deadline = deps.now() + AXODENDRON_PAGE_TIMEOUT_MS
  while (deps.now() < deadline) {
    if (deps.signal?.aborted) {
      throw new DOMException('aborted', 'AbortError')
    }
    const location = await readLocation(client).catch(() => '')
    if (location === AXODENDRON_LOGIN_URL) {
      const clicked = await evaluate(
        client,
        `(${clickOfficialW3Button.toString()})()`,
        (value) => value === true
      ).catch(() => false)
      if (clicked) {
        return true
      }
    }
    await deps.sleep(350, deps.signal)
  }
  return false
}

async function readAxodendronIdentity(
  client: W3CdpClient
): Promise<AxodendronLoginIdentity | undefined> {
  const response = await evaluate(
    client,
    `(async()=>{try{const r=await fetch(${JSON.stringify(AXODENDRON_IDENTITY_URL)},{credentials:'include',cache:'no-store',redirect:'manual',headers:{Accept:'application/json'}});return {status:r.status,body:await r.text()}}catch{return {status:0,body:''}}})()`,
    (value) =>
      isRecord(value)
        ? {
            status: typeof value.status === 'number' ? value.status : 0,
            body: typeof value.body === 'string' ? value.body : ''
          }
        : { status: 0, body: '' }
  )
  if (response.status !== 200) {
    return undefined
  }
  let body: unknown
  try {
    body = JSON.parse(response.body)
  } catch {
    return undefined
  }
  if (!isRecord(body)) {
    return undefined
  }
  const user = body.user
  if (!isRecord(user)) {
    return undefined
  }
  const { id, username } = user
  return typeof id === 'string' && id && typeof username === 'string' && username
    ? { id, username }
    : undefined
}

async function readAxodendronCookie(
  client: W3CdpClient
): Promise<ReturnType<typeof mapAxodendronSessionCookie>> {
  const result = await client.send('Network.getCookies', {
    urls: [AXODENDRON_COOKIE_URL]
  })
  const rawCookies = Array.isArray(result.cookies) ? result.cookies : []
  const candidates = rawCookies.filter(
    (value): value is Record<string, unknown> =>
      isRecord(value) && value.name === 'axodendron_session'
  )
  if (candidates.length !== 1) {
    return undefined
  }
  const [cookie] = candidates
  return mapAxodendronSessionCookie({
    name: cookie.name,
    value: cookie.value,
    domain: cookie.domain,
    path: cookie.path,
    secure: cookie.secure,
    httpOnly: cookie.httpOnly,
    session: cookie.session,
    expires: cookie.expires,
    sameSite: cookie.sameSite
  })
}

async function runChromeLogin(
  deps: W3ChromeSourceDeps,
  config: W3AccountConfig
): Promise<AxodendronChromeLoginResult> {
  let certificateRejected = false
  const result = await runWithSystemChromeCdp(
    deps,
    'axodendron-system-chrome-login-',
    async (client): Promise<AxodendronChromeLoginResult> => {
      const unlisten = installAxodendronCertificateHandling(client, () => {
        certificateRejected = true
      })
      try {
        await client.send('Security.enable')
        await client.send('Security.setOverrideCertificateErrors', { override: true })
        await client.send('Page.enable')
        await client.send('Network.enable')
        await deps.sleep(W3_SOURCE_WARMUP_MS, deps.signal)
        const w3Location = await navigateToStableLocation(
          deps,
          client,
          W3_SOURCE_SSO_TARGET,
          W3_SOURCE_NAV_TIMEOUT_MS,
          (location) => location.startsWith('https://w3.huawei.com/')
        )
        if (!w3Location || w3Location.includes(W3_LOGIN_PAGE_MARKER)) {
          return { kind: certificateRejected ? 'certificate-rejected' : 'chrome-sso-failed' }
        }
        const w3Subject = await readW3Subject(client, config)
        if (!w3Subject) {
          return { kind: 'chrome-sso-failed' }
        }
        const loginLocation = await navigateToStableLocation(
          deps,
          client,
          AXODENDRON_LOGIN_URL,
          AXODENDRON_PAGE_TIMEOUT_MS,
          (location) => location === AXODENDRON_LOGIN_URL
        )
        if (!loginLocation) {
          return { kind: certificateRejected ? 'certificate-rejected' : 'unavailable' }
        }
        if (!(await waitForOfficialLoginButton(deps, client))) {
          return { kind: certificateRejected ? 'certificate-rejected' : 'chrome-sso-failed' }
        }
        const deadline = deps.now() + AXODENDRON_LOGIN_TIMEOUT_MS
        while (deps.now() < deadline) {
          if (deps.signal?.aborted) {
            throw new DOMException('aborted', 'AbortError')
          }
          const location = await readLocation(client).catch(() => '')
          if (location.startsWith(`${AXODENDRON_ORIGIN}/axodendron`)) {
            const identity = await readAxodendronIdentity(client).catch(() => undefined)
            if (identity) {
              if (identity.username !== w3Subject) {
                return { kind: 'identity-unconfirmed' }
              }
              const cookie = await readAxodendronCookie(client).catch(() => undefined)
              if (!cookie) {
                return { kind: 'session-missing' }
              }
              return {
                kind: 'verified',
                w3Subject,
                candidate: { identity, cookie }
              }
            }
          }
          await deps.sleep(1000, deps.signal)
        }
        return { kind: certificateRejected ? 'certificate-rejected' : 'timeout' }
      } finally {
        unlisten()
      }
    }
  )
  if (result.ok) {
    return result.value
  }
  if (result.reason === 'chrome-not-found') {
    return { kind: 'chrome-not-found' }
  }
  if (result.reason === 'aborted') {
    return { kind: 'cancelled' }
  }
  if (result.reason === 'proxy-auth-failed') {
    return { kind: 'proxy-auth-failed' }
  }
  if (result.reason === 'session-failed' && certificateRejected) {
    return { kind: 'certificate-rejected' }
  }
  return { kind: 'unavailable' }
}

export async function collectAxodendronLoginFromSystemChrome(
  deps: W3ChromeSourceDeps,
  config: W3AccountConfig,
  signal: AbortSignal
): Promise<AxodendronChromeLoginResult> {
  const timeout = AbortSignal.timeout(CHROME_LOGIN_DEADLINE_MS)
  const combined = AbortSignal.any([signal, timeout])
  const result = await runChromeLogin({ ...deps, signal: combined }, config)
  if (signal.aborted) {
    return { kind: 'cancelled' }
  }
  return timeout.aborted ? { kind: 'timeout' } : result
}
