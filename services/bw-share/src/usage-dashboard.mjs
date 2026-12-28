import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { operationsOverview, operationsPerson } from './usage-operations-view.mjs'
import { ShareError } from './errors.mjs'
import { tokenMatches } from './tokens.mjs'
import { DAY_MS, isUsageDay, readUsageReport, shanghaiDay } from './usage-report.mjs'

const isoDay = (time) => new Date(time).toISOString().slice(0, 10)

const searchKey = randomBytes(32)
const filterKeys = ['start', 'end', 'version', 'feature', 'activity', 'depth', 'errors', 'sort']
const navigationKeys = ['page', 'person', 'log', 'logPage']

function sealSearch(query) {
  const nonce = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', searchKey, nonce)
  const sealed = Buffer.concat([cipher.update(query, 'utf8'), cipher.final()])
  return Buffer.concat([nonce, cipher.getAuthTag(), sealed]).toString('base64url')
}

function openSearch(sealed) {
  if (!sealed || sealed.length > 1500 || !/^[a-zA-Z0-9_-]+$/.test(sealed)) {
    return ''
  }
  const data = Buffer.from(sealed, 'base64url')
  if (data.length < 29) {
    return ''
  }
  try {
    const cipher = createDecipheriv('aes-256-gcm', searchKey, data.subarray(0, 12))
    cipher.setAuthTag(data.subarray(12, 28))
    return Buffer.concat([cipher.update(data.subarray(28)), cipher.final()]).toString('utf8')
  } catch {
    return ''
  }
}

async function redirectFilters(request, response, basePath) {
  if (request.headers['content-type']?.split(';')[0] !== 'application/x-www-form-urlencoded') {
    throw new ShareError(415, 'invalid_filters', 'Use application/x-www-form-urlencoded.')
  }
  const encoder = new TextDecoder()
  let text = ''
  let bytes = 0
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    bytes += chunk.length
    if (bytes > 8192) {
      throw new ShareError(413, 'filters_too_large', 'Filters are too large.')
    }
    text += encoder.decode(chunk, { stream: true })
  }
  const form = new URLSearchParams(text + encoder.decode())
  const params = new URLSearchParams()
  for (const key of filterKeys) {
    const value = form.get(key)
    if (value) {
      params.set(key, value.slice(0, 256))
    }
  }
  const query = form.get('q')?.trim().slice(0, 256)
  if (query) {
    params.set('search', sealSearch(query))
  }
  response.writeHead(303, { location: `${basePath}/operations?${params}#profiles` })
  response.end()
}

/**
 * Deployment path prefix (e.g. "/monica") taken from BW_SHARE_PUBLIC_BASE_URL. The service usually
 * sits behind a reverse proxy that strips the prefix, so every link we emit must add it back or the
 * browser lands on the gateway's root instead of this dashboard.
 *
 * @param {import('./config.mjs').ShareConfig} config
 */
function basePathOf(config) {
  if (!config.publicBaseUrl) {
    return ''
  }
  try {
    return new URL(config.publicBaseUrl).pathname.replace(/\/+$/, '')
  } catch {
    return ''
  }
}

/**
 * @param {import('node:http').IncomingMessage} request
 * @param {import('node:http').ServerResponse} response
 * @param {import('./config.mjs').ShareConfig} config
 * @param {URL} url
 * @param {number} now
 */
export async function serveUsageDashboard(request, response, config, url, now) {
  if (!config.operationsPassword) {
    throw new ShareError(404, 'not_found', 'Unknown route.')
  }
  response.setHeader('cache-control', 'no-store')
  response.setHeader('x-robots-tag', 'noindex, nofollow')
  response.setHeader('x-content-type-options', 'nosniff')
  response.setHeader('referrer-policy', 'no-referrer')
  const authorization = request.headers.authorization?.match(/^Basic ([A-Za-z0-9+/=]+)$/i)
  const credential = authorization
    ? Buffer.from(authorization[1], 'base64').toString('utf8')
    : undefined
  if (!tokenMatches(credential, `operations:${config.operationsPassword}`)) {
    response.writeHead(401, {
      'www-authenticate': 'Basic realm="Monica Operations", charset="UTF-8"'
    })
    response.end()
    return
  }
  const basePath = basePathOf(config)
  if (url.pathname === '/operations' && request.method === 'POST') {
    await redirectFilters(request, response, basePath)
    return
  }
  if (request.method !== 'GET') {
    throw new ShareError(405, 'method_not_allowed', 'Use GET.', { allow: 'GET' })
  }
  const today = shanghaiDay.format(new Date(now))
  const end = url.searchParams.get('end') ?? today
  const start = url.searchParams.get('start') ?? isoDay(Date.parse(today) - 6 * DAY_MS)
  if (
    !isUsageDay(start) ||
    !isUsageDay(end) ||
    start > end ||
    end > today ||
    Date.parse(end) - Date.parse(start) >= 90 * DAY_MS
  ) {
    throw new ShareError(400, 'invalid_range', '选择 1 至 90 天，结束日期不得晚于今天。')
  }

  if (url.pathname === '/api/usage-summary') {
    const report = await readUsageReport(config.dataDir, start, end, {
      usageMapFile: config.usageMapFile
    })
    response.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
    response.end(JSON.stringify(report))
    return
  }
  const params = new URLSearchParams({ start, end })
  for (const key of [...filterKeys.slice(2), ...navigationKeys]) {
    const value = url.searchParams.get(key)
    if (value) {
      params.set(key, value.slice(0, 256))
    }
  }
  const sealed = url.searchParams.get('search')
  const query = openSearch(sealed)
  if (query) {
    params.set('search', sealed)
  }
  const person = params.get('person')
  const report = await readUsageReport(config.dataDir, start, end, {
    profiles: true,
    person,
    usageMapFile: config.usageMapFile
  })
  const profile = person ? report.people.find(({ key }) => key === person) : undefined
  response.writeHead(person && !profile ? 404 : 200, {
    'content-type': 'text/html; charset=utf-8',
    'content-security-policy':
      "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"
  })
  response.end(
    person
      ? operationsPerson(report, params, profile, basePath)
      : operationsOverview(report, params, query, basePath)
  )
}
