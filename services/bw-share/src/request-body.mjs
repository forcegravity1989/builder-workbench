import { ShareError } from './errors.mjs'

/**
 * A decodable body can be larger than the HTML it carries: JSON escaping turns one byte into six
 * (`<`). The cap below bounds what the client may send; the authoritative size check runs on
 * the decoded payload.
 */
const BODY_LIMIT_FACTOR = 6
const JSON_OVERHEAD_BYTES = 1024 * 1024
/**
 * @param {import('node:http').IncomingMessage} req
 * @param {number} maxBytes
 * @param {ReturnType<typeof createBodyBudget>} budget
 * @returns {Promise<unknown>}
 */
export function readJsonBody(req, maxBytes, budget) {
  const limit = maxBytes * BODY_LIMIT_FACTOR + JSON_OVERHEAD_BYTES
  const declared = Number(req.headers['content-length'])
  if (Number.isFinite(declared) && declared > limit) {
    req.resume()
    return Promise.reject(tooLarge())
  }
  return new Promise((resolve, reject) => {
    /** @type {Buffer[]} */
    const chunks = []
    let size = 0
    let held = 0
    let settled = false
    const settle = (error, value) => {
      if (settled) {
        return
      }
      settled = true
      budget.release(held)
      if (error) {
        reject(error)
      } else {
        resolve(value)
      }
    }
    req.on('data', (chunk) => {
      if (settled) {
        return
      }
      size += chunk.length
      if (size > limit) {
        settle(tooLarge())
        return
      }
      if (!budget.reserve(chunk.length)) {
        settle(new ShareError(503, 'busy', 'Too many uploads in flight; retry shortly.'))
        return
      }
      held += chunk.length
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (settled) {
        return
      }
      let body
      try {
        body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      } catch {
        settle(new ShareError(400, 'bad_request', 'Request body must be valid JSON.'))
        return
      }
      settle(null, body)
    })
    req.on('error', (error) => settle(error))
  })
}

/** @returns {ShareError} */
function tooLarge() {
  return new ShareError(413, 'too_large', 'Request body is too large.')
}

/**
 * @param {number} limit
 */
export function createBodyBudget(limit) {
  let inflight = 0
  return {
    /** @param {number} bytes */
    reserve(bytes) {
      if (inflight + bytes > limit) {
        return false
      }
      inflight += bytes
      return true
    },
    /** @param {number} bytes */
    release(bytes) {
      inflight = Math.max(0, inflight - bytes)
    }
  }
}
