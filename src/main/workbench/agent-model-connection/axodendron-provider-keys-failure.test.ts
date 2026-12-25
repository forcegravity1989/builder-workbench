import type { Session } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  BuiltInKeyFailureSchema,
  formatBuiltInKeyStatus
} from '../../../shared/workbench/built-in-key-status'
import { setMainHttpClient, type MainHttpClient } from '../../network/http-client'
import { createAxodendronAccountRequest } from './axodendron-account-request'
import { createAxodendronProviderKeys, selectAxodendronSlot } from './axodendron-provider-keys'

function makeSession(fetchImpl: Session['fetch']): Session {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: request only invokes session.fetch.
  return { fetch: fetchImpl } as unknown as Session
}

const testHttpClient: MainHttpClient = {
  fetch: async () => new Response(null),
  fetchFromSession: (targetSession, url, init) => targetSession.fetch(url, init),
  proxySession: () => null
}

const aiPdu = {
  id: '1148e1f1-3718-4d19-990a-545900ca8450',
  name: 'AI PDU Coding',
  clusters: ['AI PDU', '内部-黄区']
} as const

const gts = {
  id: '4dbf92cb-d364-4b40-87cb-8a240bf25ee1',
  name: 'GTS 专业智能体',
  clusters: ['cowork', 'cowork-external']
} as const

type KeysAccount = Parameters<typeof createAxodendronProviderKeys>[0]

function makeKeysAccount() {
  let owner = 3
  const status = vi
    .fn<KeysAccount['status']>()
    .mockResolvedValue({ kind: 'signed-in', name: 'Tester' })
  const snapshot = vi
    .fn<KeysAccount['snapshot']>()
    .mockReturnValue({ kind: 'signed-in', name: 'Tester' })
  const request = vi.fn<KeysAccount['request']>().mockResolvedValue({ status: 0 })
  const markExpired = vi.fn<KeysAccount['markExpired']>((expectedOwner) => {
    if (owner === expectedOwner) {
      owner += 1
    }
  })
  const generation = vi.fn<KeysAccount['generation']>(() => owner)
  return {
    account: { status, snapshot, request, markExpired, generation } satisfies KeysAccount,
    status,
    snapshot,
    request,
    markExpired,
    bumpGeneration: () => {
      owner += 1
    }
  }
}

beforeEach(() => {
  setMainHttpClient(testHttpClient)
})

afterEach(() => {
  setMainHttpClient(null)
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('Axodendron BYOK key fetch and error fidelity', () => {
  it('uses extended timeout for BYOK routes, coalesces concurrent listings per session, and redacts unsafe network errors', async () => {
    vi.useFakeTimers()
    vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms: number) => {
      const controller = new AbortController()
      setTimeout(() => controller.abort(), ms)
      return controller.signal
    })

    let fetchCalls = 0
    let resolveListing!: (response: Response) => void
    const session = makeSession((url, init) => {
      fetchCalls += 1
      if (String(url).endsWith('/api/auth/me')) {
        return Promise.resolve(
          new Response(JSON.stringify({ user: { id: 'u1', username: 'u1' } }), {
            status: 200,
            headers: { 'content-type': 'application/json' }
          })
        )
      }
      return new Promise<Response>((resolve, reject) => {
        resolveListing = resolve
        init?.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
      })
    })

    const request = createAxodendronAccountRequest(
      () => session,
      () => 0
    )
    await request('/api/auth/me')
    expect(AbortSignal.timeout).toHaveBeenCalledWith(30_000)

    // Concurrent BYOK listing reads on the same session share one underlying fetch;
    // cancelling one caller must not abort the remaining caller waiting just below the timeout.
    const quotaAbort = new AbortController()
    const warmPromise = request('/api/workspace/byok', session)
    const quotaPromise = request('/api/workspace/byok', session, quotaAbort.signal)
    expect(fetchCalls).toBe(2)
    await vi.advanceTimersByTimeAsync(89_999)

    quotaAbort.abort()
    expect(await quotaPromise).toEqual({ status: 0 })

    resolveListing(
      new Response(JSON.stringify({ channels: [] }), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      })
    )
    expect(await warmPromise).toEqual({ status: 200, body: { channels: [] } })

    // When the sole caller cancels, the underlying fetch aborts and the next retry starts fresh.
    const soleAbort = new AbortController()
    const cancelledOnly = request('/api/workspace/byok', session, soleAbort.signal)
    expect(fetchCalls).toBe(3)
    soleAbort.abort()
    expect(await cancelledOnly).toEqual({ status: 0 })

    // Timeout vs allowlisted network code redaction (never leaks internal hostnames, IPs, or HTML bodies).
    const listing = request('/api/workspace/byok')
    const plaintext = request('/api/workspace/byok/channel/plaintext?slot_id=slot')
    expect(fetchCalls).toBe(5)
    await vi.advanceTimersByTimeAsync(90_000)
    expect(await listing).toEqual({ status: 0, timedOut: true })
    expect(await plaintext).toEqual({ status: 0, timedOut: true })

    const denied = makeSession(async () => new Response(null, { status: 403 }))
    expect(await request('/api/workspace/byok/channel/plaintext?slot_id=slot', denied)).toEqual({
      status: 403
    })
    expect(AbortSignal.timeout).toHaveBeenLastCalledWith(90_000)
    const netErrSession = makeSession(async () => {
      throw new Error(
        'Failed to fetch https://internal-gateway.example.corp:8443/byok (10.20.30.40): net::ERR_CONNECTION_TIMED_OUT'
      )
    })
    expect(
      await createAxodendronAccountRequest(
        () => netErrSession,
        () => 0
      )('/api/workspace/byok')
    ).toEqual({
      status: 0,
      error: 'net::ERR_CONNECTION_TIMED_OUT'
    })

    const unsafeErrSession = makeSession(async () => {
      throw new Error('TLS failure at https://internal-gateway.example.corp/secret (10.20.30.40)')
    })
    expect(
      await createAxodendronAccountRequest(
        () => unsafeErrSession,
        () => 0
      )('/api/workspace/byok')
    ).toEqual({ status: 0 })

    const html200Session = makeSession(
      async () =>
        new Response('<html>internal-login-token-secret</html>', {
          status: 200,
          headers: { 'content-type': 'text/html' }
        })
    )
    expect(
      await createAxodendronAccountRequest(
        () => html200Session,
        () => 0
      )('/api/workspace/byok')
    ).toEqual({ status: 200 })
  })

  it('preserves strict slot selection and records specific failure causes for listing and plaintext stages', async () => {
    // Priority cluster matching & strict rejection of duplicate channels or duplicate slots.
    const validListing = {
      channels: [
        {
          channel_id: 'ch_pdu',
          channel_name: 'AI PDU Coding',
          provisioned_keys: [
            { id: 'slot_fallback', credential_api_cluster: '内部-黄区' },
            { id: 'slot_primary', credential_api_cluster: 'AI PDU' }
          ]
        },
        {
          channel_id: 'ch_gts',
          channel_name: 'GTS 专业智能体',
          provisioned_keys: [{ id: 'slot_gts', credential_api_cluster: 'cowork-external' }]
        }
      ]
    }
    expect(selectAxodendronSlot(validListing, aiPdu.name, aiPdu.clusters)).toEqual({
      kind: 'ready',
      channel: 'ch_pdu',
      slot: 'slot_primary',
      cluster: 'AI PDU'
    })
    expect(selectAxodendronSlot(validListing, gts.name, gts.clusters)).toEqual({
      kind: 'ready',
      channel: 'ch_gts',
      slot: 'slot_gts',
      cluster: 'cowork-external'
    })
    expect(
      selectAxodendronSlot(
        {
          channels: [
            {
              channel_id: 'ch_dup',
              channel_name: 'AI PDU Coding',
              provisioned_keys: [
                { id: 's1', credential_api_cluster: 'AI PDU' },
                { id: 's2', credential_api_cluster: 'AI PDU' }
              ]
            }
          ]
        },
        aiPdu.name,
        aiPdu.clusters
      )
    ).toEqual({ kind: 'failed' })

    const mock = makeKeysAccount()
    const changed = vi.fn()
    const keys = createAxodendronProviderKeys(mock.account, changed)

    // A sign-out and re-login can reuse the same Electron partition.
    for (const oldStatus of [401, 200]) {
      const switched = makeKeysAccount()
      let finishOld!: (response: Response) => void
      const oldListing = new Promise<Response>((resolve) => {
        finishOld = resolve
      })
      const fetch = vi
        .fn<Session['fetch']>()
        .mockReturnValueOnce(oldListing)
        .mockResolvedValueOnce(Response.json(validListing))
        .mockResolvedValueOnce(Response.json({ plaintext: 'sk-test-demo-key-1234567890abcdef' }))
      const session = makeSession(fetch)
      const request = createAxodendronAccountRequest(() => session, switched.account.generation)
      const providers = createAxodendronProviderKeys({ ...switched.account, request }, vi.fn())
      const old = providers.prepare(aiPdu, true, true)
      switched.bumpGeneration()
      providers.invalidate()
      const freshOwner = switched.account.generation()
      const fresh = providers.prepare(aiPdu, true, true)
      finishOld(Response.json({ channels: [] }, { status: oldStatus }))
      await Promise.all([old, fresh])
      expect(switched.markExpired).not.toHaveBeenCalledWith(freshOwner)
      expect(providers.current(aiPdu.id).status).toBe('ready')
      expect(fetch).toHaveBeenCalledTimes(3)
    }

    // 1. Listing rate limit (HTTP 429) surfaces rate-limit failure to both providers sharing the listing.
    mock.request.mockResolvedValueOnce({ status: 429 })
    await Promise.all([keys.prepare(aiPdu, true), keys.prepare(gts, true)])
    expect(mock.request).toHaveBeenCalledTimes(1)
    expect(keys.current(aiPdu.id)).toMatchObject({
      status: 'failed',
      failure: { kind: 'rate-limit' }
    })
    expect(keys.current(gts.id)).toMatchObject({
      status: 'failed',
      failure: { kind: 'rate-limit' }
    })

    // 2. Listing timeout surfaces timeout failure.
    mock.request.mockResolvedValueOnce({ status: 0, timedOut: true })
    await keys.prepare(aiPdu, true)
    expect(keys.current(aiPdu.id)).toMatchObject({
      status: 'failed',
      failure: { kind: 'timeout' }
    })

    // 3. Listing succeeds while one provider plaintext hits HTTP 503 and the other succeeds.
    mock.request.mockImplementation(async (path: string) => {
      if (path === '/api/workspace/byok') {
        return { status: 200, body: validListing }
      }
      if (path.includes('ch_pdu')) {
        return { status: 200, body: { plaintext: 'sk-test-demo-key-1234567890abcdef' } }
      }
      return { status: 503 }
    })
    await Promise.all([keys.prepare(aiPdu, true), keys.prepare(gts, true)])
    expect(keys.current(aiPdu.id)).toMatchObject({
      status: 'ready',
      key: 'sk-test-demo-key-1234567890abcdef'
    })
    expect(keys.current(gts.id)).toMatchObject({
      status: 'failed',
      key: null,
      failure: { kind: 'http', status: 503 }
    })

    // 4. Plaintext 401 marks session expired and invalidates cached state.
    mock.request.mockImplementation(async (path: string) =>
      path === '/api/workspace/byok' ? { status: 200, body: validListing } : { status: 401 }
    )
    await keys.prepare(gts, true)
    expect(mock.markExpired).toHaveBeenCalledTimes(1)
  })

  it('formats primary built-in key failure prompts directly without generic hiding and rejects unsafe error codes', () => {
    expect(formatBuiltInKeyStatus('failed')).toBe('无法获取密钥')
    expect(formatBuiltInKeyStatus('failed', { kind: 'rate-limit' })).toBe(
      '无法获取密钥：请求受限流（HTTP 429）'
    )
    expect(formatBuiltInKeyStatus('failed', { kind: 'timeout' })).toBe('无法获取密钥：请求超时')
    expect(formatBuiltInKeyStatus('failed', { kind: 'forbidden' })).toBe(
      '无法获取密钥：访问被拒绝（HTTP 403）'
    )
    expect(formatBuiltInKeyStatus('failed', { kind: 'http', status: 502 })).toBe(
      '无法获取密钥：网关服务异常（HTTP 502）'
    )
    expect(formatBuiltInKeyStatus('failed', { kind: 'http', status: 404 })).toBe(
      '无法获取密钥：请求失败（HTTP 404）'
    )
    expect(
      formatBuiltInKeyStatus('failed', {
        kind: 'network',
        code: 'net::ERR_CONNECTION_REFUSED'
      })
    ).toBe('无法获取密钥：网络连接失败（net::ERR_CONNECTION_REFUSED）')
    expect(formatBuiltInKeyStatus('failed', { kind: 'invalid-response' })).toBe(
      '无法获取密钥：网关返回数据格式异常'
    )
    expect(formatBuiltInKeyStatus('failed', { kind: 'account-unconfirmed' })).toBe(
      '无法获取密钥：建木登录状态暂未确认'
    )

    expect(
      BuiltInKeyFailureSchema.safeParse({
        kind: 'network',
        code: 'https://internal.example.corp/api'
      }).success
    ).toBe(false)
    expect(
      BuiltInKeyFailureSchema.safeParse({
        kind: 'network',
        code: '10.12.34.56'
      }).success
    ).toBe(false)
  })
})
