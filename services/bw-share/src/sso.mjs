import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { ShareError } from './errors.mjs'
import { callbackUrl, exchangeCode } from './sso-oauth.mjs'

export { claimString, extractMatchedText } from './sso-oauth.mjs'

const COOKIE_NAME = 'bw_share_session_v2'
const STATE_COOKIE_PREFIX = 'bw_share_login_'
const SESSION_TTL_MS = 12 * 60 * 60 * 1000
const STATE_TTL_MS = 10 * 60 * 1000
const STATE_LIMIT = 1000
const CLAIM_NAME = /^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)?$/
const PARAM_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/

const REQUIRED_ENV = [
  'BW_SHARE_SSO_CLIENT_ID',
  'BW_SHARE_SSO_CLIENT_SECRET',
  'BW_SHARE_SSO_AUTHORIZE_URL',
  'BW_SHARE_SSO_TOKEN_URL',
  'BW_SHARE_SSO_USERINFO_URL',
  'BW_SHARE_SSO_SESSION_SECRET'
]
const OPTIONAL_ENV = [
  'BW_SHARE_SSO_SCOPE',
  'BW_SHARE_SSO_SUBJECT_CLAIM',
  'BW_SHARE_SSO_USERNAME_CLAIM',
  'BW_SHARE_SSO_DISPLAY_NAME_CLAIM',
  'BW_SHARE_SSO_DISPLAY_NAME_MATCH',
  'BW_SHARE_SSO_AUTHORIZE_PARAMS'
]

/**
 * One configured identity source, or SSO left off.
 * The field set follows axodendron's OAuth provider: authorize / token / userinfo,
 * subject and username claims, and an optional display-name expression.
 *
 * @typedef {object} SsoSettings
 * @property {boolean} enabled
 * @property {string} [publicBaseUrl]
 * @property {string} [clientId]
 * @property {string} [clientSecret]
 * @property {string} [authorizeUrl]
 * @property {string} [tokenUrl]
 * @property {string} [userinfoUrl]
 * @property {string} [scope]
 * @property {string} [subjectClaim]
 * @property {string} [usernameClaim]
 * @property {string} [displayNameClaim]
 * @property {string} [displayNameClaimMatch]
 * @property {Record<string, string>} [authorizeParams]
 * @property {string} [sessionSecret]
 * @property {boolean} [secureCookie]
 */

/**
 * Empty SSO settings leave the service in its anonymous annotation mode.
 * Any SSO variable turns the rest into a startup requirement, including the public origin
 * the identity source will redirect back to.
 *
 * @param {NodeJS.ProcessEnv} env
 * @param {string} publicBaseUrl
 * @returns {SsoSettings}
 */
export function loadSsoConfig(env, publicBaseUrl) {
  const touched = [...REQUIRED_ENV, ...OPTIONAL_ENV].some((key) => envValue(env, key) !== '')
  if (!touched) {
    return { enabled: false }
  }
  const missing = REQUIRED_ENV.filter((key) => envValue(env, key) === '')
  if (!publicBaseUrl) {
    missing.push('BW_SHARE_PUBLIC_BASE_URL')
  }
  if (missing.length > 0) {
    throw new Error(
      `SSO configuration is incomplete. Set ${missing.join(', ')}, or leave every BW_SHARE_SSO_* variable empty.`
    )
  }
  const sessionSecret = envValue(env, 'BW_SHARE_SSO_SESSION_SECRET')
  if (sessionSecret.length < 16) {
    throw new Error('BW_SHARE_SSO_SESSION_SECRET must be at least 16 characters.')
  }
  const subjectClaim = envValue(env, 'BW_SHARE_SSO_SUBJECT_CLAIM') || 'sub'
  const usernameClaim = envValue(env, 'BW_SHARE_SSO_USERNAME_CLAIM') || 'uid'
  const displayNameClaim = envValue(env, 'BW_SHARE_SSO_DISPLAY_NAME_CLAIM') || 'name'
  readClaimName('BW_SHARE_SSO_SUBJECT_CLAIM', subjectClaim)
  readClaimName('BW_SHARE_SSO_USERNAME_CLAIM', usernameClaim)
  readClaimName('BW_SHARE_SSO_DISPLAY_NAME_CLAIM', displayNameClaim)
  const displayNameClaimMatch = envValue(env, 'BW_SHARE_SSO_DISPLAY_NAME_MATCH')
  if (displayNameClaimMatch) {
    if (displayNameClaimMatch.length > 200) {
      throw new Error('BW_SHARE_SSO_DISPLAY_NAME_MATCH must be at most 200 characters.')
    }
    try {
      new RegExp(displayNameClaimMatch)
    } catch {
      throw new Error('BW_SHARE_SSO_DISPLAY_NAME_MATCH must be a valid regular expression.')
    }
  }
  return {
    enabled: true,
    publicBaseUrl,
    clientId: envValue(env, 'BW_SHARE_SSO_CLIENT_ID'),
    clientSecret: envValue(env, 'BW_SHARE_SSO_CLIENT_SECRET'),
    authorizeUrl: readHttpUrl(
      envValue(env, 'BW_SHARE_SSO_AUTHORIZE_URL'),
      'BW_SHARE_SSO_AUTHORIZE_URL'
    ),
    tokenUrl: readHttpUrl(envValue(env, 'BW_SHARE_SSO_TOKEN_URL'), 'BW_SHARE_SSO_TOKEN_URL'),
    userinfoUrl: readHttpUrl(
      envValue(env, 'BW_SHARE_SSO_USERINFO_URL'),
      'BW_SHARE_SSO_USERINFO_URL'
    ),
    scope: envValue(env, 'BW_SHARE_SSO_SCOPE'),
    subjectClaim,
    usernameClaim,
    displayNameClaim,
    displayNameClaimMatch,
    authorizeParams: readAuthorizeParams(envValue(env, 'BW_SHARE_SSO_AUTHORIZE_PARAMS')),
    sessionSecret,
    secureCookie: publicBaseUrl.startsWith('https:')
  }
}

/**
 * Only a same-service share page may be restored after login.
 *
 * @param {unknown} raw
 * @param {string} [prefix]
 */
export function safeShareRedirect(raw, prefix = '') {
  const value = String(raw ?? '').trim()
  if (
    !value.startsWith('/') ||
    value.startsWith('//') ||
    value.includes('\\') ||
    value.length > 512 ||
    /\p{Cc}/u.test(value)
  ) {
    return '/'
  }
  let url
  try {
    url = new URL(value, 'http://share.local')
  } catch {
    return '/'
  }
  if (
    url.origin !== 'http://share.local' ||
    !url.pathname.startsWith(`${prefix}/`) ||
    (!/^\/s\/[A-Za-z0-9_-]{22}$/.test(url.pathname.slice(prefix.length)) &&
      value !== `${prefix}/api/auth/session`)
  ) {
    return '/'
  }
  return `${url.pathname}${url.search}`
}

/**
 * Browser location for the viewer document. The public base may include a prefix
 * (/monica); a root-relative Location would drop that prefix at the reverse proxy.
 *
 * @param {string} publicBaseUrl
 * @param {string} shareId
 */
export function viewerLoginLocation(publicBaseUrl, shareId) {
  const base = new URL(publicBaseUrl)
  const prefix = base.pathname.replace(/\/+$/, '')
  const returnPath = `${prefix}/s/${shareId}`
  return `${base.origin}${prefix}/api/auth/sso/login?redirect=${encodeURIComponent(returnPath)}`
}

/**
 * @param {object} options
 * @param {SsoSettings} options.sso
 * @param {(line: string) => void} [options.log]
 * @param {() => number} [options.now]
 * @param {typeof fetch} [options.fetchImpl]
 */
export function createSsoRuntime({
  sso,
  log = () => {},
  now = Date.now,
  fetchImpl = globalThis.fetch
}) {
  const cookiePath = sso.publicBaseUrl ? new URL(sso.publicBaseUrl).pathname : '/'
  const prefix = cookiePath === '/' ? '' : cookiePath
  /** @type {Map<string, { redirect: string, browserNonce: string, expiresAt: number }>} */
  const states = new Map()

  /** @param {string | null} redirect */
  function beginLogin(redirect) {
    assertEnabled()
    const safe = safeShareRedirect(redirect, prefix)
    if (safe === '/') {
      throw new ShareError(400, 'bad_request', 'SSO login requires a share viewer redirect.')
    }
    pruneStates()
    const state = randomBytes(32).toString('base64url')
    const browserNonce = randomBytes(32).toString('base64url')
    states.set(state, { redirect: safe, browserNonce, expiresAt: now() + STATE_TTL_MS })
    return {
      location: buildAuthorizeUrl(/** @type {Required<SsoSettings>} */ (sso), state),
      cookie: writeStateCookie(state, browserNonce, STATE_TTL_MS)
    }
  }

  /**
   * @param {URLSearchParams} query
   * @param {string} cookies
   * @returns {Promise<{ location: string, cookies: string[] } | null>}
   */
  async function completeLogin(query, cookies) {
    assertEnabled()
    const state = (query.get('state') ?? '').trim()
    const pending = states.get(state)
    if (!pending || readCookie(cookies, STATE_COOKIE_PREFIX + state) !== pending.browserNonce) {
      return null
    }
    states.delete(state)
    const clearState = writeStateCookie(state, '', 0)
    const failed = { location: withSsoError(pending.redirect), cookies: [clearState] }
    const providerError = (query.get('error') ?? '').trim()
    const code = (query.get('code') ?? '').trim()
    if (pending.expiresAt <= now() || providerError || !code) {
      if (providerError) {
        log('sso authorization rejected by identity provider')
      }
      return failed
    }
    try {
      const identity = await exchangeCode(
        /** @type {Required<SsoSettings>} */ (sso),
        code,
        fetchImpl
      )
      return {
        location: pending.redirect,
        cookies: [clearState, writeCookie(COOKIE_NAME, seal(identity), SESSION_TTL_MS, cookiePath)]
      }
    } catch (error) {
      log(`sso login failed: ${error instanceof Error ? error.message : String(error)}`)
      return failed
    }
  }

  /**
   * @param {import('node:http').IncomingMessage} request
   * @returns {{ sub: string, username: string, name: string, expiresAt: number } | null}
   */
  function readSession(request) {
    if (!sso.enabled || !sso.sessionSecret) {
      return null
    }
    return openCookie(readCookie(request.headers.cookie ?? '', COOKIE_NAME), sso.sessionSecret, now)
  }

  /** @param {import('node:http').IncomingMessage} request */
  function sessionView(request) {
    const user = readSession(request)
    return {
      ssoEnabled: sso.enabled,
      user: user ? { username: user.username } : null
    }
  }

  function pruneStates() {
    const current = now()
    for (const [token, pending] of states) {
      if (pending.expiresAt <= current) {
        states.delete(token)
      }
    }
    while (states.size >= STATE_LIMIT) {
      const oldest = states.keys().next().value
      if (oldest === undefined) {
        break
      }
      states.delete(oldest)
    }
  }

  function assertEnabled() {
    if (!sso.enabled) {
      throw new ShareError(404, 'sso_disabled', 'SSO is not configured on this share service.')
    }
  }

  /**
   * @param {string} state
   * @param {string} value
   * @param {number} maxAgeMs
   */
  function writeStateCookie(state, value, maxAgeMs) {
    return writeCookie(
      STATE_COOKIE_PREFIX + state,
      value,
      maxAgeMs,
      new URL(callbackUrl(sso)).pathname
    )
  }

  /**
   * @param {string} name
   * @param {string} value
   * @param {number} maxAgeMs
   * @param {string} path
   */
  function writeCookie(name, value, maxAgeMs, path) {
    const parts = [
      `${name}=${value}`,
      'HttpOnly',
      `Path=${path}`,
      'SameSite=Lax',
      `Max-Age=${Math.floor(maxAgeMs / 1000)}`
    ]
    if (sso.secureCookie) {
      parts.push('Secure')
    }
    return parts.join('; ')
  }

  /**
   * @param {{ sub: string, username: string, name: string }} identity
   */
  function seal(identity) {
    const payload = Buffer.from(
      JSON.stringify({
        v: 1,
        sub: identity.sub,
        username: identity.username,
        name: identity.name,
        exp: Math.floor((now() + SESSION_TTL_MS) / 1000)
      })
    ).toString('base64url')
    const signature = sign(payload, /** @type {string} */ (sso.sessionSecret))
    return `${payload}.${signature}`
  }

  return { beginLogin, completeLogin, readSession, sessionView }
}

/**
 * Auth routes live here so the share handler stays a dispatcher.
 *
 * @param {object} ctx
 * @param {import('node:http').IncomingMessage} ctx.request
 * @param {import('node:http').ServerResponse} ctx.response
 * @param {URL} ctx.url
 * @param {string} ctx.method
 * @param {ReturnType<typeof createSsoRuntime>} ctx.sso
 * @param {Function} ctx.sendJson
 * @param {Function} ctx.writeHeaders
 * @param {(allow: string) => ShareError} ctx.methodNotAllowed
 * @returns {Promise<boolean>}
 */
export async function dispatchAuthRoute({
  request,
  response,
  url,
  method,
  sso,
  sendJson,
  writeHeaders,
  methodNotAllowed
}) {
  if (url.pathname === '/api/auth/session') {
    if (method !== 'GET' && method !== 'HEAD') {
      throw methodNotAllowed('GET, HEAD')
    }
    sendJson(response, 200, sso.sessionView(request), method)
    return true
  }
  if (url.pathname === '/api/auth/sso/login') {
    if (method !== 'GET') {
      throw methodNotAllowed('GET')
    }
    const login = sso.beginLogin(url.searchParams.get('redirect'))
    writeHeaders(response, 302, {
      location: login.location,
      'set-cookie': login.cookie,
      'cache-control': 'no-store',
      'referrer-policy': 'no-referrer'
    })
    response.end()
    return true
  }
  if (url.pathname === '/api/auth/sso/callback') {
    if (method !== 'GET') {
      throw methodNotAllowed('GET')
    }
    const result = await sso.completeLogin(url.searchParams, request.headers.cookie ?? '')
    if (!result) {
      writeHeaders(response, 400, {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
        'content-security-policy': "default-src 'none'; base-uri 'none'; frame-ancestors 'none'",
        'referrer-policy': 'no-referrer'
      })
      response.end(
        '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>W3 登录已失效</title>' +
          '<h1>W3 登录已失效</h1><p>请重新打开原分享链接，再登录 W3。</p></html>'
      )
      return true
    }
    response.setHeader('set-cookie', result.cookies)
    writeHeaders(response, 302, {
      location: result.location,
      'cache-control': 'no-store',
      'referrer-policy': 'no-referrer'
    })
    response.end()
    return true
  }
  return false
}

/**
 * @param {string} payload
 * @param {string} secret
 */
function sign(payload, secret) {
  return createHmac('sha256', secret).update(payload).digest('base64url')
}

/**
 * @param {string} token
 * @param {string} secret
 * @param {() => number} now
 * @returns {{ sub: string, username: string, name: string, expiresAt: number } | null}
 */
function openCookie(token, secret, now) {
  const parts = token.split('.')
  if (parts.length !== 2) {
    return null
  }
  const [payload, signature] = parts
  const expected = sign(payload, secret)
  const actualBytes = Buffer.from(signature)
  const expectedBytes = Buffer.from(expected)
  if (actualBytes.length !== expectedBytes.length || !timingSafeEqual(actualBytes, expectedBytes)) {
    return null
  }
  let data
  try {
    data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'))
  } catch {
    return null
  }
  if (
    !data ||
    data.v !== 1 ||
    typeof data.sub !== 'string' ||
    typeof data.name !== 'string' ||
    typeof data.exp !== 'number' ||
    data.exp * 1000 <= now()
  ) {
    return null
  }
  return {
    sub: data.sub,
    expiresAt: data.exp * 1000,
    username: typeof data.username === 'string' ? data.username : '',
    name: data.name
  }
}

/**
 * @param {Required<SsoSettings>} settings
 * @param {string} state
 */
function buildAuthorizeUrl(settings, state) {
  const url = new URL(settings.authorizeUrl)
  for (const [key, value] of Object.entries(settings.authorizeParams)) {
    url.searchParams.set(key, value)
  }
  url.searchParams.set('response_type', 'code')
  url.searchParams.set('client_id', settings.clientId)
  url.searchParams.set('redirect_uri', callbackUrl(settings))
  url.searchParams.set('state', state)
  if (settings.scope) {
    url.searchParams.set('scope', settings.scope)
  }
  return url.toString()
}

function withSsoError(path) {
  const url = new URL(path, 'http://share.local')
  url.searchParams.set('sso_error', 'login_failed')
  return `${url.pathname}${url.search}`
}

/**
 * @param {NodeJS.ProcessEnv} env
 * @param {string} key
 */
function envValue(env, key) {
  return (env[key] ?? '').trim()
}

/**
 * @param {string} raw
 * @param {string} name
 */
function readHttpUrl(raw, name) {
  let url
  try {
    url = new URL(raw)
  } catch {
    throw new Error(`${name} must be an absolute http(s) URL.`)
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error(`${name} must use http or https.`)
  }
  if (url.username || url.password) {
    throw new Error(`${name} must not carry credentials.`)
  }
  return url.toString()
}

/** @param {string} raw */
function readAuthorizeParams(raw) {
  if (!raw) {
    return {}
  }
  let parsed
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw new Error('BW_SHARE_SSO_AUTHORIZE_PARAMS must be a JSON object.')
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('BW_SHARE_SSO_AUTHORIZE_PARAMS must be a JSON object.')
  }
  const entries = Object.entries(parsed)
  if (entries.length > 10) {
    throw new Error('BW_SHARE_SSO_AUTHORIZE_PARAMS accepts at most 10 entries.')
  }
  /** @type {Record<string, string>} */
  const params = {}
  for (const [key, value] of entries) {
    if (
      !PARAM_NAME.test(key) ||
      typeof value !== 'string' ||
      value.length > 200 ||
      /\p{Cc}/u.test(value)
    ) {
      throw new Error(
        `BW_SHARE_SSO_AUTHORIZE_PARAMS entry "${key}" must be a short string parameter.`
      )
    }
    params[key] = value
  }
  return params
}

/**
 * @param {string} name
 * @param {string} claim
 */
function readClaimName(name, claim) {
  if (!CLAIM_NAME.test(claim)) {
    throw new Error(`${name} must be a claim name, optionally nested one level (user.uid).`)
  }
}

/**
 * @param {string} header
 * @param {string} name
 */
function readCookie(header, name) {
  for (const part of header.split(';')) {
    const eq = part.indexOf('=')
    if (eq === -1) {
      continue
    }
    if (part.slice(0, eq).trim() === name) {
      return part.slice(eq + 1).trim()
    }
  }
  return ''
}
