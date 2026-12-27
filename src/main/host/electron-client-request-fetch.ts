import { Readable, Writable } from 'node:stream'
import { net, type Session } from 'electron'
import {
  answerProxyLoginOnce,
  ProxyAuthenticationError
} from '../network/electron-proxy-credentials'
import { NULL_BODY_STATUSES, toWebBody } from '../network/readable-web-body'
import { abortSignalReason } from '../../shared/concurrency/abort-signal-reason'

// Why: matches net.fetch's toByteString; Headers rejects code points above 255 that Chromium can deliver.
function toHeaderByteString(value: string): string {
  for (let i = 0; i < value.length; i++) {
    if (value.charCodeAt(i) > 255) {
      return Buffer.from(value, 'utf-8').toString('latin1')
    }
  }
  return value
}

function buildElectronResponseHeaders(
  raw: Record<string, string | string[]>,
  fallbackLocation?: string
): Headers {
  const headers = new Headers()
  for (const [key, value] of Object.entries(raw)) {
    if (Array.isArray(value)) {
      for (const item of value) {
        headers.append(key, toHeaderByteString(item))
      }
    } else {
      headers.append(key, toHeaderByteString(value))
    }
  }
  if (fallbackLocation && !headers.has('location')) {
    headers.set('location', fallbackLocation)
  }
  return headers
}

function resolveResponseUrl(url: string, base?: string): string {
  try {
    const resolved = base ? new URL(url, base) : new URL(url)
    resolved.hash = ''
    return resolved.href
  } catch {
    return url
  }
}

function withResponseMetadata(response: Response, url: string, redirected: boolean): Response {
  Object.defineProperties(response, {
    url: { value: url },
    redirected: { value: redirected }
  })
  return response
}

/** Mirror Electron net.fetch with proxy login and manual-redirect support; net.fetch cancels both. */
export function fetchWithElectronClientRequest(
  request: Request,
  proxySession: Session,
  // Why: Bun's Request drops init.credentials (always 'include'), so callers pass the mode explicitly.
  credentialsMode?: RequestCredentials
): Promise<Response> {
  const { signal } = request
  if (signal.aborted) {
    void request.body?.cancel(abortSignalReason(signal)).catch(() => {})
    return Promise.reject(abortSignalReason(signal))
  }
  return new Promise((resolve, reject) => {
    const origin = request.headers.get('origin') ?? undefined
    const effectiveCredentials = credentialsMode ?? request.credentials
    const native = net.request({
      session: proxySession,
      method: request.method,
      url: request.url,
      origin,
      credentials:
        effectiveCredentials === 'same-origin' && !origin ? 'include' : effectiveCredentials,
      cache: request.cache,
      referrerPolicy: request.referrerPolicy,
      redirect: request.redirect
    })

    let settled = false
    const settle = (fn: () => void): void => {
      if (settled) {
        return
      }
      settled = true
      signal.removeEventListener('abort', onPreResponseAbort)
      fn()
    }
    const onPreResponseAbort = (): void => {
      settle(() => reject(abortSignalReason(signal)))
      native.abort()
    }
    signal.addEventListener('abort', onPreResponseAbort, { once: true })
    let proxyAuthenticationFailed = false
    answerProxyLoginOnce(native, proxySession, () => {
      proxyAuthenticationFailed = true
    })
    let responseUrl = resolveResponseUrl(request.url)
    let redirected = false
    native.on('redirect', (statusCode, _method, redirectUrl, responseHeaders) => {
      if (request.redirect === 'manual') {
        try {
          const headers = buildElectronResponseHeaders(responseHeaders, redirectUrl)
          const redirectResponse = withResponseMetadata(
            new Response(null, { headers, status: statusCode }),
            responseUrl,
            false
          )
          settle(() => resolve(redirectResponse))
          native.abort()
        } catch (error) {
          native.abort()
          settle(() => reject(error))
        }
        return
      }
      if (request.redirect !== 'follow') {
        return
      }
      // Why: attaching a redirect listener makes Electron wait for followRedirect before continuing.
      responseUrl = resolveResponseUrl(redirectUrl, responseUrl)
      redirected = true
      native.followRedirect()
    })
    native.on('response', (response) => {
      if (!(response instanceof Readable)) {
        native.abort()
        settle(() => reject(new TypeError('Electron response is not a readable stream')))
        return
      }
      if (response.statusCode === 407 && proxyAuthenticationFailed) {
        response.destroy()
        native.abort()
        settle(() => reject(new ProxyAuthenticationError()))
        return
      }
      // Why: a throw here escapes through Electron's emitter and quits main (e.g. a proxy's status 0).
      try {
        const headers = buildElectronResponseHeaders(response.headers)
        const bodyless = NULL_BODY_STATUSES.has(response.statusCode) || request.method === 'HEAD'
        const body = bodyless ? null : toWebBody(response, () => native.abort())
        const webResponse = withResponseMetadata(
          new Response(body, {
            headers,
            status: response.statusCode,
            statusText: response.statusMessage
          }),
          responseUrl,
          redirected
        )
        if (bodyless) {
          native.abort()
        } else {
          const onStreamAbort = (): void => {
            response.destroy(abortSignalReason(signal))
            native.abort()
          }
          signal.addEventListener('abort', onStreamAbort, { once: true })
          response.once('close', () => signal.removeEventListener('abort', onStreamAbort))
        }
        settle(() => resolve(webResponse))
      } catch (error) {
        native.abort()
        settle(() => reject(error))
      }
    })
    native.on('error', (error) => {
      settle(() => reject(proxyAuthenticationFailed ? new ProxyAuthenticationError() : error))
    })
    if (request.mode && (request.mode !== 'cors' || origin)) {
      native.setHeader('Sec-Fetch-Mode', request.mode)
    }
    for (const [key, value] of request.headers) {
      native.setHeader(key, value)
    }
    if (!request.body) {
      native.end()
    } else if (native instanceof Writable) {
      void request.body.pipeTo(Writable.toWeb(native)).then(
        () => native.end(),
        (error) => settle(() => reject(error))
      )
    } else {
      native.abort()
      settle(() => reject(new TypeError('Electron request is not a writable stream')))
    }
  })
}
