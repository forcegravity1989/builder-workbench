const HTTP_TIMEOUT_MS = 15_000
const HTTP_BODY_LIMIT = 1_000_000
const USER_AGENT = 'bw-share'
const TOKEN_RESERVED = new Set([
  'access_token',
  'refresh_token',
  'token_type',
  'expires_in',
  'scope'
])

/**
 * Read a top-level claim, or one object nested under it (`user.uid`).
 *
 * @param {unknown} info
 * @param {string} claim
 */
export function claimString(info, claim) {
  if (!info || typeof info !== 'object' || Array.isArray(info) || !claim) {
    return ''
  }
  let current = /** @type {unknown} */ (info)
  for (const part of claim.split('.')) {
    if (
      !current ||
      typeof current !== 'object' ||
      Array.isArray(current) ||
      !Object.hasOwn(current, part)
    ) {
      return ''
    }
    current = /** @type {Record<string, unknown>} */ (current)[part]
  }
  if (typeof current === 'string') {
    return current.trim()
  }
  if (typeof current === 'number' && Number.isFinite(current)) {
    return String(current)
  }
  if (typeof current === 'boolean') {
    return String(current)
  }
  return ''
}

/**
 * The first capture group wins. An unmatched expression yields an empty name so the
 * username claim can still label the annotation.
 *
 * @param {string} raw
 * @param {string} pattern
 */
export function extractMatchedText(raw, pattern) {
  const value = raw.trim()
  if (!pattern) {
    return value
  }
  let expression
  try {
    expression = new RegExp(pattern)
  } catch {
    return ''
  }
  const match = expression.exec(value)
  if (!match) {
    return ''
  }
  return (match[1] ?? match[0]).trim()
}

/** @param {import('./sso.mjs').SsoSettings} settings */
export function callbackUrl(settings) {
  return `${settings.publicBaseUrl}/api/auth/sso/callback`
}

/**
 * Authorization-code exchange, then userinfo. Matches the axodendron console login:
 * form token request, bearer GET, and a JSON POST when that GET is an error envelope.
 * Userinfo claims override extra fields returned beside the access token.
 *
 * @param {import('./sso.mjs').SsoSettings} settings
 * @param {string} code
 * @param {typeof fetch} fetchImpl
 * @returns {Promise<{ sub: string, username: string, name: string }>}
 */
export async function exchangeCode(settings, code, fetchImpl) {
  const form = new URLSearchParams({
    grant_type: 'authorization_code',
    code,
    redirect_uri: callbackUrl(settings),
    client_id: settings.clientId ?? '',
    client_secret: settings.clientSecret ?? ''
  })
  const tokenBody = await fetchJson(
    fetchImpl,
    settings.tokenUrl ?? '',
    {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        accept: 'application/json',
        'user-agent': USER_AGENT
      },
      body: form.toString()
    },
    'token'
  )
  if (isErrorEnvelope(tokenBody)) {
    throw new Error(envelopeMessage('token', tokenBody))
  }
  const accessToken = claimString(tokenBody, 'access_token')
  if (!accessToken) {
    throw new Error('token response missing access_token')
  }
  const userinfo = await fetchUserinfo(settings, accessToken, fetchImpl)
  return identityFromClaims(settings, { ...tokenExtra(tokenBody), ...userinfo })
}

/**
 * @param {import('./sso.mjs').SsoSettings} settings
 * @param {string} accessToken
 * @param {typeof fetch} fetchImpl
 * @returns {Promise<Record<string, unknown>>}
 */
async function fetchUserinfo(settings, accessToken, fetchImpl) {
  /** @type {Record<string, unknown> | null} */
  let getBody = null
  /** @type {unknown} */
  let getError = null
  try {
    getBody = await fetchJson(
      fetchImpl,
      settings.userinfoUrl ?? '',
      {
        method: 'GET',
        headers: {
          authorization: `Bearer ${accessToken}`,
          accept: 'application/json',
          'user-agent': USER_AGENT
        }
      },
      'userinfo'
    )
    if (!isErrorEnvelope(getBody)) {
      return getBody
    }
  } catch (error) {
    getError = error
  }

  /** @type {Record<string, unknown> | null} */
  let posted = null
  /** @type {unknown} */
  let postError = null
  /** @type {Record<string, string>} */
  const payload = { client_id: settings.clientId ?? '', access_token: accessToken }
  if (settings.scope) {
    payload.scope = settings.scope
  }
  try {
    posted = await fetchJson(
      fetchImpl,
      settings.userinfoUrl ?? '',
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json',
          'user-agent': USER_AGENT
        },
        body: JSON.stringify(payload)
      },
      'userinfo'
    )
    if (!isErrorEnvelope(posted)) {
      return posted
    }
  } catch (error) {
    postError = error
  }
  if (posted && isErrorEnvelope(posted)) {
    throw new Error(envelopeMessage('userinfo', posted))
  }
  if (getBody && isErrorEnvelope(getBody)) {
    throw new Error(envelopeMessage('userinfo', getBody))
  }
  throw postError || getError || new Error('userinfo failed')
}

/**
 * @param {typeof fetch} fetchImpl
 * @param {string} url
 * @param {RequestInit} init
 * @param {string} stage
 * @returns {Promise<Record<string, unknown>>}
 */
async function fetchJson(fetchImpl, url, init, stage) {
  const response = await fetchImpl(url, {
    ...init,
    redirect: 'error',
    signal: AbortSignal.timeout(HTTP_TIMEOUT_MS)
  })
  const text = await response.text()
  if (text.length > HTTP_BODY_LIMIT) {
    throw new Error(`${stage} response is too large`)
  }
  if (!response.ok) {
    throw new Error(`${stage} endpoint status ${response.status}`)
  }
  try {
    const parsed = JSON.parse(text)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('not an object')
    }
    return parsed
  } catch {
    throw new Error(`${stage} response was not a JSON object`)
  }
}

/** @param {Record<string, unknown>} raw */
function tokenExtra(raw) {
  /** @type {Record<string, unknown>} */
  const extra = {}
  for (const [key, value] of Object.entries(raw)) {
    if (!TOKEN_RESERVED.has(key)) {
      extra[key] = value
    }
  }
  return extra
}

/** @param {Record<string, unknown>} info */
function isErrorEnvelope(info) {
  return Boolean(
    claimString(info, 'errorCode') || claimString(info, 'errorDesc') || claimString(info, 'error')
  )
}

/**
 * @param {string} stage
 * @param {Record<string, unknown>} info
 */
function envelopeMessage(stage, info) {
  const code = claimString(info, 'errorCode') || claimString(info, 'error')
  const description = claimString(info, 'errorDesc') || claimString(info, 'error_description')
  if (!code) {
    return `${stage} rejected the request`
  }
  if (!description) {
    return `${stage} errorCode ${code}`
  }
  return `${stage} errorCode ${code}: ${description.slice(0, 200)}`
}

/**
 * @param {import('./sso.mjs').SsoSettings} settings
 * @param {Record<string, unknown>} info
 */
function identityFromClaims(settings, info) {
  const subject = plainId(claimString(info, settings.subjectClaim ?? ''), 128)
  const username = plainId(claimString(info, settings.usernameClaim ?? ''), 50)
  const named = clip(
    extractMatchedText(
      claimString(info, settings.displayNameClaim ?? ''),
      settings.displayNameClaimMatch ?? ''
    ),
    50
  )
  const name = named || username
  if (!subject || !username) {
    const keys = Object.keys(info).sort().join(', ')
    throw new Error(
      `sso profile is missing a subject (${settings.subjectClaim}) or an author account (${settings.usernameClaim}; have ${keys})`
    )
  }
  return { sub: subject, username, name }
}

/**
 * @param {string} value
 * @param {number} max
 */
function plainId(value, max) {
  const trimmed = value.trim()
  if (!trimmed || trimmed.length > max || /\p{Cc}/u.test(trimmed)) {
    return ''
  }
  return trimmed
}

/**
 * @param {string} value
 * @param {number} max
 */
function clip(value, max) {
  const cleaned = value.replace(/\p{Cc}/gu, '').trim()
  return [...cleaned].slice(0, max).join('')
}
