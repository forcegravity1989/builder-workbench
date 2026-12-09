/**
 * @param {string | string[] | undefined} value
 */
export function headerValue(value) {
  if (Array.isArray(value)) {
    return value[0] ?? ''
  }
  return value ?? ''
}

/** @param {string | string[] | undefined} value */
export function firstHeader(value) {
  return headerValue(value).split(',')[0].trim()
}

/** @param {string | string[] | undefined} value */
export function lastHeader(value) {
  return headerValue(value).split(',').at(-1)?.trim() ?? ''
}

/**
 * Headers go through setHeader so the access log can read back content-length after the response
 * finishes; headers passed straight to writeHead are not retained.
 *
 * @param {import('node:http').ServerResponse} res
 * @param {number} status
 * @param {Record<string, string>} headers
 */
export function writeHeaders(res, status, headers) {
  for (const [name, value] of Object.entries(headers)) {
    res.setHeader(name, value)
  }
  res.writeHead(status)
}

/**
 * @param {import('node:http').ServerResponse} res
 * @param {number} status
 * @param {unknown} body
 * @param {string} [method]
 * @param {Record<string, string>} [headers]
 */
export function sendJson(res, status, body, method, headers = {}) {
  const payload = Buffer.from(JSON.stringify(body), 'utf8')
  writeHeaders(res, status, {
    ...headers,
    'content-type': 'application/json; charset=utf-8',
    'content-length': String(payload.length),
    'cache-control': 'no-store'
  })
  res.end(method === 'HEAD' ? undefined : payload)
}
