import { getEventListeners } from 'node:events'
import { PassThrough, Readable, Writable } from 'node:stream'
import { session, type AuthInfo } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type LoginResult = { called: boolean; username?: string; password?: string }

type CapturedNativeRequest = {
  options: {
    url: string
    method?: string
    redirect?: string
  }
  aborted: boolean
  followRedirectCalls: number
  emitLogin: (authInfo: AuthInfo) => LoginResult
  emitRedirect: (
    statusCode: number,
    method: string,
    redirectUrl: string,
    responseHeaders: Record<string, string[]>
  ) => void
  emitResponse: (
    statusCode: number,
    headers?: Record<string, string | string[]>,
    chunks?: string[],
    error?: Error
  ) => void
  emitResponseThenError: (
    statusCode: number,
    headers: Record<string, string | string[]>,
    chunks: string[],
    error: Error
  ) => void
  emitOpenResponse: (
    statusCode: number,
    headers: Record<string, string | string[]>,
    chunks: Buffer[]
  ) => PassThrough
  emitError: (error: Error) => void
}

type FakeSession = {
  fetch: (url: string, init?: RequestInit) => Promise<Response>
}

function makeFakeSession(): FakeSession {
  return {
    fetch: async (_url, init) => {
      if (init?.redirect === 'manual') {
        throw new Error('Redirect was cancelled')
      }
      return new Response('{}', { status: 200 })
    }
  }
}

let defaultSession = makeFakeSession()
const nativeRequests: CapturedNativeRequest[] = []
let onNativeEnd: ((req: CapturedNativeRequest) => void) | null = null

vi.mock('electron', () => ({
  session: {
    get defaultSession() {
      return defaultSession
    }
  },
  net: {
    request(options: CapturedNativeRequest['options']) {
      const req = Object.assign(
        new Writable({
          write(_chunk, _enc, cb) {
            cb()
          }
        }),
        {
          setHeader: () => {},
          followRedirect: () => {
            captured.followRedirectCalls += 1
          },
          abort: () => {
            captured.aborted = true
          }
        }
      )
      const captured: CapturedNativeRequest = {
        options,
        aborted: false,
        followRedirectCalls: 0,
        emitLogin(authInfo) {
          let result: LoginResult = { called: false }
          req.emit('login', authInfo, (username?: string, password?: string) => {
            result = { called: true, username, password }
          })
          return result
        },
        emitRedirect(statusCode, method, redirectUrl, responseHeaders) {
          req.emit('redirect', statusCode, method, redirectUrl, responseHeaders)
        },
        emitResponse(
          statusCode,
          responseHeaders = { 'content-type': 'application/json' },
          chunks = ['{}'],
          error
        ) {
          const response = Object.assign(Readable.from(chunks.map((chunk) => Buffer.from(chunk))), {
            statusCode,
            statusMessage: 'OK',
            headers: responseHeaders
          })
          req.emit('response', response)
          if (error) {
            response.destroy(error)
          }
        },
        emitError(error) {
          req.emit('error', error)
        },
        emitResponseThenError(statusCode, responseHeaders, chunks, error) {
          const response = Object.assign(new PassThrough(), {
            statusCode,
            statusMessage: 'Proxy Authentication Required',
            headers: responseHeaders
          })
          req.emit('response', response)
          response.once('data', () => {
            setImmediate(() => {
              response.destroy(error)
              req.emit('error', error)
            })
          })
          for (const chunk of chunks) {
            response.write(Buffer.from(chunk))
          }
        },
        emitOpenResponse(statusCode, responseHeaders, chunks) {
          const response = Object.assign(new PassThrough(), {
            statusCode,
            statusMessage: 'Proxy Authentication Required',
            headers: responseHeaders
          })
          req.emit('response', response)
          for (const chunk of chunks) {
            response.write(chunk)
          }
          return response
        }
      }
      nativeRequests.push(captured)
      req.on('finish', () => {
        onNativeEnd?.(captured)
      })
      return req
    }
  }
}))

import { setElectronProxyCredentialsForSession } from '../network/electron-proxy-credentials'
import { electronHttpClient } from './electron-http-client'
import { fetchWithElectronManualRedirects } from './electron-manual-redirect-fetch'
import { fetchWithElectronClientRequest } from './electron-client-request-fetch'

const PROXY_AUTH_INFO: AuthInfo = {
  isProxy: true,
  scheme: 'basic',
  host: 'proxy.example',
  port: 8080,
  realm: 'corp'
}

const PROXY_CREDENTIALS = {
  host: 'proxy.example',
  port: 8080,
  username: 'alice',
  password: 'secret'
}

describe('Electron main HTTP manual redirects and proxy authentication', () => {
  beforeEach(() => {
    defaultSession = makeFakeSession()
    nativeRequests.length = 0
    onNativeEnd = null
  })

  afterEach(() => {
    setElectronProxyCredentialsForSession(session.defaultSession, null)
  })

  it('returns manual redirects from electronHttpClient.fetch instead of session.fetch', async () => {
    onNativeEnd = (req) => {
      req.emitRedirect(302, 'GET', 'https://auth.example/callback', {
        location: ['/callback'],
        'set-cookie': ['a=1; Path=/', 'b=2; Path=/']
      })
    }

    const response = await electronHttpClient.fetch('https://auth.example/start', {
      method: 'POST',
      redirect: 'manual',
      body: '{"step":1}'
    })

    expect(nativeRequests[0]?.options.redirect).toBe('manual')
    expect(nativeRequests[0]?.aborted).toBe(true)
    expect(response.status).toBe(302)
    expect(response.url).toBe('https://auth.example/start')
    expect(response.redirected).toBe(false)
    expect(response.headers.get('location')).toBe('/callback')
    expect(response.headers.getSetCookie()).toEqual(['a=1; Path=/', 'b=2; Path=/'])
    expect(nativeRequests[0]?.followRedirectCalls).toBe(0)
  })

  it('preserves final URL and redirect metadata for successful and origin-407 responses', async () => {
    let responseIndex = 0
    let originLoginResult: LoginResult | null = null
    onNativeEnd = (req) => {
      const currentResponseIndex = responseIndex++
      const isOrigin407 = currentResponseIndex !== 0
      req.emitRedirect(302, 'GET', `${isOrigin407 ? 'http' : 'https'}://api.example/v2`, {
        location: ['/v2']
      })
      if (currentResponseIndex === 0) {
        req.emitResponse(200)
      } else if (currentResponseIndex === 1) {
        originLoginResult = req.emitLogin(PROXY_AUTH_INFO)
        req.emitResponse(
          407,
          {
            'content-type': 'text/plain',
            'proxy-authenticate': ['Basic realm="origin"'],
            'x-origin-response': 'origin-407'
          },
          ['origin said 407']
        )
      } else {
        originLoginResult = req.emitLogin(PROXY_AUTH_INFO)
        req.emitResponse(407, { 'proxy-authenticate': ['Basic realm="origin"'] }, [])
      }
    }

    const response = await electronHttpClient.fetchWithProxyAuthentication!(
      'https://api.example/v1#section'
    )

    expect(response.status).toBe(200)
    expect(response.url).toBe('https://api.example/v2')
    expect(response.redirected).toBe(true)
    expect(nativeRequests[0]?.followRedirectCalls).toBe(1)

    const originErrorResponse =
      await electronHttpClient.fetchWithProxyAuthentication!('http://api.example/v1')

    expect(originLoginResult).toEqual({ called: true, username: undefined, password: undefined })
    expect(originErrorResponse.status).toBe(407)
    expect(originErrorResponse.url).toBe('http://api.example/v2')
    expect(originErrorResponse.redirected).toBe(true)
    expect(originErrorResponse.headers.get('x-origin-response')).toBe('origin-407')
    await expect(originErrorResponse.text()).resolves.toBe('origin said 407')

    const emptyOriginErrorResponse =
      await electronHttpClient.fetchWithProxyAuthentication!('http://api.example/v1')

    expect(originLoginResult).toEqual({ called: true, username: undefined, password: undefined })
    expect(emptyOriginErrorResponse.status).toBe(407)
    expect(emptyOriginErrorResponse.url).toBe('http://api.example/v2')
    await expect(emptyOriginErrorResponse.text()).resolves.toBe('')
  })

  it('preserves the request URL and non-redirected metadata for direct responses', async () => {
    onNativeEnd = (req) => {
      req.emitResponse(200, { 'content-type': 'text/plain' }, ['ok'])
    }

    const response = await electronHttpClient.fetchWithProxyAuthentication!(
      'https://api.example/status#section'
    )

    expect(response.url).toBe('https://api.example/status')
    expect(response.redirected).toBe(false)
  })

  it('byte-string-encodes non-Latin-1 header values on manual-redirect responses like net.fetch', async () => {
    onNativeEnd = (req) => {
      req.emitResponse(200, { 'content-type': 'text/plain', 'x-price': '5€' }, ['ok'])
    }

    const response = await electronHttpClient.fetch('https://auth.example/status', {
      redirect: 'manual'
    })

    expect(response.status).toBe(200)
    expect(response.headers.get('x-price')).toBe(Buffer.from('5€', 'utf-8').toString('latin1'))
    expect(await response.text()).toBe('ok')
  })

  it('answers proxy challenges, classifies rejected-auth request errors, and detaches abort listeners', async () => {
    setElectronProxyCredentialsForSession(session.defaultSession, PROXY_CREDENTIALS)
    const loginResults: LoginResult[] = []
    onNativeEnd = (req) => {
      loginResults.push(req.emitLogin(PROXY_AUTH_INFO))
      loginResults.push(req.emitLogin(PROXY_AUTH_INFO))
      req.emitRedirect(307, 'POST', 'https://api.example/v2', {})
    }

    const request = new Request('https://api.example/v1', {
      method: 'POST',
      redirect: 'manual',
      body: '{}'
    })

    const response = await fetchWithElectronClientRequest(request, session.defaultSession)

    expect(loginResults).toEqual([
      { called: true, username: 'alice', password: 'secret' },
      { called: true, username: undefined, password: undefined }
    ])
    expect(response.status).toBe(307)
    expect(response.url).toBe('https://api.example/v1')
    expect(response.redirected).toBe(false)
    expect(response.headers.get('location')).toBe('https://api.example/v2')
    expect(getEventListeners(request.signal, 'abort')).toHaveLength(0)

    onNativeEnd = (req) => {
      loginResults.push(req.emitLogin(PROXY_AUTH_INFO))
      loginResults.push(req.emitLogin(PROXY_AUTH_INFO))
      const error = new Error('net::ERR_PROXY_AUTH_REQUESTED_WITH_NO_CONNECTION')
      req.emitResponse(
        407,
        { 'proxy-authenticate': ['Basic realm="proxy"'] },
        ['proxy 407 body'],
        error
      )
      req.emitError(error)
    }
    const rejectedRequest = new Request('https://api.example/v1')

    await expect(
      fetchWithElectronClientRequest(rejectedRequest, session.defaultSession)
    ).rejects.toMatchObject({ name: 'ProxyAuthenticationError' })
    expect(loginResults.slice(2)).toEqual([
      { called: true, username: 'alice', password: 'secret' },
      { called: true, username: undefined, password: undefined }
    ])
    expect(getEventListeners(rejectedRequest.signal, 'abort')).toHaveLength(0)

    onNativeEnd = (req) => {
      loginResults.push(req.emitLogin(PROXY_AUTH_INFO))
      loginResults.push(req.emitLogin(PROXY_AUTH_INFO))
      req.emitResponseThenError(
        407,
        { 'proxy-authenticate': ['Basic realm="proxy"'] },
        ['proxy 407 body'],
        new Error('net::ERR_PROXY_AUTH_REQUESTED')
      )
    }
    const rejectedAfterDataRequest = new Request('https://api.example/v1')

    await expect(
      fetchWithElectronClientRequest(rejectedAfterDataRequest, session.defaultSession)
    ).rejects.toMatchObject({ name: 'ProxyAuthenticationError' })
    expect(loginResults.slice(4)).toEqual([
      { called: true, username: 'alice', password: 'secret' },
      { called: true, username: undefined, password: undefined }
    ])
    expect(getEventListeners(rejectedAfterDataRequest.signal, 'abort')).toHaveLength(0)

    for (const message of [
      'net::ERR_TUNNEL_CONNECTION_FAILED',
      'net::ERR_INVALID_AUTH_CREDENTIALS'
    ]) {
      onNativeEnd = (req) => {
        req.emitLogin(PROXY_AUTH_INFO)
        req.emitLogin(PROXY_AUTH_INFO)
        req.emitError(new Error(message))
      }
      await expect(
        fetchWithElectronClientRequest(new Request('http://api.example/v1'), session.defaultSession)
      ).rejects.toMatchObject({ message })
    }

    onNativeEnd = (req) => {
      req.emitLogin(PROXY_AUTH_INFO)
      req.emitLogin(PROXY_AUTH_INFO)
      req.emitResponseThenError(
        407,
        { 'proxy-authenticate': ['Basic realm="origin"'] },
        ['origin body prefix'],
        new Error('net::ERR_CONNECTION_RESET')
      )
    }
    const resetRequest = new Request('http://api.example/v1')

    await expect(
      fetchWithElectronClientRequest(resetRequest, session.defaultSession)
    ).rejects.toMatchObject({ message: 'net::ERR_CONNECTION_RESET' })
    expect(getEventListeners(resetRequest.signal, 'abort')).toHaveLength(0)

    const largeOriginBody = Buffer.alloc(128 * 1024, 0x78)
    const largeOriginStream: { current: PassThrough | null } = { current: null }
    onNativeEnd = (req) => {
      req.emitLogin(PROXY_AUTH_INFO)
      largeOriginStream.current = req.emitOpenResponse(
        407,
        { 'proxy-authenticate': ['Basic realm="origin"'] },
        [largeOriginBody]
      )
    }
    const largeOriginResponse = await fetchWithElectronClientRequest(
      new Request('http://api.example/v1'),
      session.defaultSession
    )

    expect(largeOriginResponse.status).toBe(407)
    expect(largeOriginStream.current?.readableEnded).toBe(false)
    const largeOriginBodyRead = largeOriginResponse.arrayBuffer()
    largeOriginStream.current?.end()
    expect(Buffer.from(await largeOriginBodyRead)).toEqual(largeOriginBody)

    const neverEndingOriginStream: { current: PassThrough | null } = { current: null }
    onNativeEnd = (req) => {
      req.emitLogin(PROXY_AUTH_INFO)
      neverEndingOriginStream.current = req.emitOpenResponse(
        407,
        { 'proxy-authenticate': ['Basic realm="origin"'] },
        [Buffer.from('never ending origin body')]
      )
    }
    const neverEndingOriginResponse = await fetchWithElectronClientRequest(
      new Request('http://api.example/v1'),
      session.defaultSession
    )

    expect(neverEndingOriginResponse.status).toBe(407)
    expect(neverEndingOriginStream.current?.readableEnded).toBe(false)
    const neverEndingOriginBodyRead = neverEndingOriginResponse.text()
    neverEndingOriginStream.current?.end()
    await expect(neverEndingOriginBodyRead).resolves.toBe('never ending origin body')

    const erroredNativeRequest: { current: CapturedNativeRequest | null } = { current: null }
    onNativeEnd = (req) => {
      req.emitLogin(PROXY_AUTH_INFO)
      req.emitLogin(PROXY_AUTH_INFO)
      erroredNativeRequest.current = req
      req.emitOpenResponse(407, { 'proxy-authenticate': ['Basic realm="origin"'] }, [
        Buffer.from('origin response body')
      ])
    }
    const erroredOriginResponse = await fetchWithElectronClientRequest(
      new Request('http://api.example/v1'),
      session.defaultSession
    )
    const erroredOriginBodyRead = erroredOriginResponse.text()
    erroredNativeRequest.current?.emitError(new Error('net::ERR_CONNECTION_RESET'))

    await expect(erroredOriginBodyRead).rejects.toMatchObject({
      message: 'net::ERR_CONNECTION_RESET'
    })
  })

  it('classifies an unsupported CONNECT proxy-auth scheme without a login event', async () => {
    onNativeEnd = (req) => {
      req.emitError(new Error('net::ERR_PROXY_AUTH_UNSUPPORTED'))
    }

    await expect(
      fetchWithElectronClientRequest(new Request('https://api.example/v1'), session.defaultSession)
    ).rejects.toMatchObject({ name: 'ProxyAuthenticationError' })
  })

  it('answers 407 challenges in fetchWithElectronManualRedirects and aborts the request when the body is cancelled', async () => {
    setElectronProxyCredentialsForSession(session.defaultSession, PROXY_CREDENTIALS)
    let loginResult: LoginResult | null = null
    onNativeEnd = (req) => {
      loginResult = req.emitLogin(PROXY_AUTH_INFO)
      req.emitResponse(200, { 'content-type': 'image/png' }, ['png'])
    }
    const response = await fetchWithElectronManualRedirects(
      'https://clients2.google.com/service/update2/crx'
    )

    expect(loginResult).toEqual({ called: true, username: 'alice', password: 'secret' })
    expect(nativeRequests[0]?.aborted).toBe(false)
    await response.body?.cancel()
    expect(nativeRequests[0]?.aborted).toBe(true)
  })
})
