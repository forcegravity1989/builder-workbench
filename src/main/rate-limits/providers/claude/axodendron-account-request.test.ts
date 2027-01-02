import type { Session } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { NetworkProxySettings } from '../../../../shared/network/network-proxy'
import { ProxyAuthenticationError } from '../../../network/electron-proxy-credentials'
import { createAxodendronAccountRequest } from '../../../workbench/agent-model-connection/axodendron-account-request'

type FetchFromSession = (
  targetSession: Session,
  url: string,
  init?: RequestInit,
  proxy?: NetworkProxySettings
) => Promise<Response>

const harness = vi.hoisted(() => ({
  fetchFromSession: vi.fn<FetchFromSession>(),
  proxySettings: vi.fn(() => ({
    httpProxyUrl: 'http://proxy.example:8080',
    httpProxyBypassRules: '*.huawei.com;localhost'
  }))
}))

vi.mock('../../../network/http-client', () => ({
  getMainHttpClient: () => ({ fetchFromSession: harness.fetchFromSession })
}))
vi.mock('../../../browser/network/execution-routes/browser-network-proxy-settings-source', () => ({
  readNetworkProxySettings: () => harness.proxySettings()
}))

function makeSession(): Session {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the mocked client only forwards this session value.
  return {} as unknown as Session
}

beforeEach(() => {
  harness.fetchFromSession.mockReset()
  harness.proxySettings.mockReset().mockReturnValue({
    httpProxyUrl: 'http://proxy.example:8080',
    httpProxyBypassRules: '*.huawei.com;localhost'
  })
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('createAxodendronAccountRequest', () => {
  it('marks request timeout separately from caller abort', async () => {
    const timeoutController = new AbortController()
    const timeoutSpy = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(timeoutController.signal)
    const timeoutError = new Error('The operation timed out')
    const partition = makeSession()
    harness.fetchFromSession.mockImplementationOnce(
      (_partition, _url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(timeoutError))
        })
    )
    const request = createAxodendronAccountRequest(
      () => partition,
      () => 0
    )

    const timedOutPromise = request('/api/workspace/byok')
    timeoutController.abort(timeoutError)
    expect(await timedOutPromise).toEqual({ status: 0, timedOut: true })

    timeoutSpy.mockReturnValue(new AbortController().signal)
    harness.fetchFromSession.mockImplementationOnce(
      (_partition, _url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error('aborted')))
        })
    )
    const controller = new AbortController()
    const cancelledPromise = request('/api/workspace/byok', partition, controller.signal)
    controller.abort(new Error('cancelled by caller for https://internal.corp.example/secret'))
    expect(await cancelledPromise).toEqual({ status: 0 })

    harness.fetchFromSession.mockResolvedValueOnce(
      new Response(JSON.stringify({ ok: true }), {
        headers: { 'content-type': 'application/json' }
      })
    )
    const regularRequest = request('/api/auth/me', partition)
    await expect(regularRequest).resolves.toEqual({ status: 200, body: { ok: true } })
    expect(timeoutSpy.mock.calls.map(([milliseconds]) => milliseconds)).toEqual([
      90_000, 90_000, 30_000
    ])
  })

  it('returns status 200 without leaking a non-JSON body and forwards proxy settings', async () => {
    const htmlBody = '<html>secret-internal-token-12345</html>'
    const partition = makeSession()
    harness.fetchFromSession.mockResolvedValueOnce(
      new Response(htmlBody, {
        status: 200,
        headers: { 'content-type': 'text/html' }
      })
    )
    const request = createAxodendronAccountRequest(
      () => partition,
      () => 0
    )
    const result = await request('/api/workspace/byok/upstream-usage')

    expect(result).toEqual({ status: 200 })
    expect(result.error).toBeUndefined()
    expect(result.body).toBeUndefined()
    expect(harness.fetchFromSession).toHaveBeenCalledWith(
      partition,
      expect.stringContaining('/api/workspace/byok/upstream-usage'),
      expect.objectContaining({ credentials: 'include' }),
      {
        httpProxyUrl: 'http://proxy.example:8080',
        httpProxyBypassRules: '*.huawei.com;localhost'
      }
    )
  })

  it('returns only allowlisted network codes and never retries proxy authentication directly', async () => {
    const partition = makeSession()
    harness.fetchFromSession.mockRejectedValueOnce(
      new Error(
        'Failed to fetch https://secret.internal.corp:8443/api (10.12.34.56): net::ERR_CONNECTION_REFUSED'
      )
    )
    const request = createAxodendronAccountRequest(
      () => partition,
      () => 0
    )
    const netResult = await request('/api/workspace/byok')
    expect(netResult).toEqual({ status: 0, error: 'net::ERR_CONNECTION_REFUSED' })

    const cause = Object.assign(new Error('connect ECONNREFUSED 10.12.34.56:443'), {
      code: 'ECONNREFUSED'
    })
    harness.fetchFromSession.mockRejectedValueOnce(
      new TypeError('fetch failed https://secret.internal.corp/api', { cause })
    )
    const errnoResult = await request('/api/workspace/byok')
    expect(errnoResult).toEqual({ status: 0, error: 'ECONNREFUSED' })

    harness.fetchFromSession.mockRejectedValueOnce(
      new Error('Gateway https://secret.internal.corp/path at 10.12.34.56 refused handshake')
    )
    const unsafeResult = await request('/api/workspace/byok')
    expect(unsafeResult).toEqual({ status: 0 })
    expect(unsafeResult.error).toBeUndefined()

    harness.fetchFromSession.mockRejectedValueOnce(new ProxyAuthenticationError())
    const proxyResult = await request('/api/auth/me')
    expect(proxyResult).toEqual({ status: 0, proxyAuthenticationFailed: true })
    expect(harness.fetchFromSession).toHaveBeenCalledTimes(4)
  })

  it('coalesces concurrent listing requests while allowing one caller to cancel', async () => {
    const partition = makeSession()
    let finishListing: ((response: Response) => void) | undefined
    let fetchSignal: AbortSignal | null | undefined
    harness.fetchFromSession.mockImplementationOnce(
      (_partition, _url, init) =>
        new Promise<Response>((resolve, reject) => {
          finishListing = resolve
          fetchSignal = init?.signal
          init?.signal?.addEventListener('abort', () => reject(new Error('shared request aborted')))
        })
    )
    const request = createAxodendronAccountRequest(
      () => partition,
      () => 0
    )
    const shared = request('/api/workspace/byok')
    const cancellation = new AbortController()
    const cancelled = request('/api/workspace/byok', partition, cancellation.signal)

    expect(harness.fetchFromSession).toHaveBeenCalledOnce()
    expect(harness.fetchFromSession).toHaveBeenCalledWith(
      partition,
      expect.stringContaining('/api/workspace/byok'),
      expect.anything(),
      {
        httpProxyUrl: 'http://proxy.example:8080',
        httpProxyBypassRules: '*.huawei.com;localhost'
      }
    )
    cancellation.abort()
    await expect(cancelled).resolves.toEqual({ status: 0 })
    expect(fetchSignal?.aborted).toBe(false)

    finishListing?.(
      new Response(JSON.stringify({ channels: [] }), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      })
    )
    await expect(shared).resolves.toEqual({ status: 200, body: { channels: [] } })

    harness.fetchFromSession.mockImplementationOnce(
      (_partition, _url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error('aborted')))
        })
    )
    const soleAbort = new AbortController()
    const cancelledOnly = request('/api/workspace/byok', partition, soleAbort.signal)
    soleAbort.abort()
    await expect(cancelledOnly).resolves.toEqual({ status: 0 })
    expect(harness.fetchFromSession).toHaveBeenCalledTimes(2)
  })
})
