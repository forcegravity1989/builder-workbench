import type { Session } from 'electron'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createAxodendronAccountRequest } from '../../../workbench/agent-model-connection/axodendron-account-request'

function makeSession(fetchImpl: Session['fetch']): Session {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: request only calls session.fetch.
  return { fetch: fetchImpl } as unknown as Session
}

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('createAxodendronAccountRequest', () => {
  it('marks request timeout separately from caller abort', async () => {
    const timeoutController = new AbortController()
    vi.spyOn(AbortSignal, 'timeout').mockReturnValue(timeoutController.signal)
    const timeoutError = new Error('The operation timed out')
    const session = makeSession(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(timeoutError))
        })
    )
    const request = createAxodendronAccountRequest(
      () => session,
      () => 0
    )

    const timedOutPromise = request('/api/workspace/byok')
    timeoutController.abort(timeoutError)
    expect(await timedOutPromise).toEqual({ status: 0, timedOut: true })

    vi.spyOn(AbortSignal, 'timeout').mockReturnValue(new AbortController().signal)
    const controller = new AbortController()
    const cancelledPromise = request('/api/workspace/byok', session, controller.signal)
    controller.abort(new Error('cancelled by caller for https://internal.corp.example/secret'))
    expect(await cancelledPromise).toEqual({ status: 0 })
  })

  it('returns status 200 without leaking body when HTTP 200 response is non-JSON', async () => {
    const htmlBody = '<html>secret-internal-token-12345</html>'
    const session = makeSession(
      async () =>
        new Response(htmlBody, {
          status: 200,
          headers: { 'content-type': 'text/html' }
        })
    )
    const request = createAxodendronAccountRequest(
      () => session,
      () => 0
    )
    const result = await request('/api/workspace/byok/upstream-usage')
    expect(result).toEqual({ status: 200 })
    expect(result.error).toBeUndefined()
    expect(result.body).toBeUndefined()
  })

  it('returns only allowlisted network codes and drops internal domains, IPs, and URLs', async () => {
    const netErrorSession = makeSession(async () => {
      throw new Error(
        'Failed to fetch https://secret.internal.corp:8443/api (10.12.34.56): net::ERR_CONNECTION_REFUSED'
      )
    })
    const netResult = await createAxodendronAccountRequest(
      () => netErrorSession,
      () => 0
    )('/api/workspace/byok')
    expect(netResult).toEqual({ status: 0, error: 'net::ERR_CONNECTION_REFUSED' })

    const errnoSession = makeSession(async () => {
      const cause = Object.assign(new Error('connect ECONNREFUSED 10.12.34.56:443'), {
        code: 'ECONNREFUSED'
      })
      throw new TypeError('fetch failed https://secret.internal.corp/api', { cause })
    })
    const errnoResult = await createAxodendronAccountRequest(
      () => errnoSession,
      () => 0
    )('/api/workspace/byok')
    expect(errnoResult).toEqual({ status: 0, error: 'ECONNREFUSED' })

    const unsafeSession = makeSession(async () => {
      throw new Error('Gateway https://secret.internal.corp/path at 10.12.34.56 refused handshake')
    })
    const unsafeResult = await createAxodendronAccountRequest(
      () => unsafeSession,
      () => 0
    )('/api/workspace/byok')
    expect(unsafeResult).toEqual({ status: 0 })
    expect(unsafeResult.error).toBeUndefined()
  })
})
