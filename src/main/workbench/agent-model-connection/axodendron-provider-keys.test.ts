import { session } from 'electron'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { NetworkProxySettings } from '../../../shared/network/network-proxy'
import { BuiltInKeyFailureSchema } from '../../../shared/workbench/built-in-key-status'
import { ProxyAuthenticationError } from '../../network/electron-proxy-credentials'
import { applyProxyToAccountSessions } from './account-proxy-session-registry'
import { createAxodendronAccount } from './axodendron-account'
import { createAxodendronProviderKeys, selectAxodendronSlot } from './axodendron-provider-keys'
import { runAxodendronW3Login } from './axodendron-w3-login'
import { probeModelEndpoint } from './provider-probe'

const provider = { id: 'provider-id', name: 'Provider', clusters: ['cluster'] }
type AccountResponse = { status: number; body?: unknown; proxyAuthenticationFailed?: true }

const harness = vi.hoisted(() => {
  let loginDestroyed = false
  const accountPartition = {
    clearStorageData: vi.fn(async () => undefined),
    clearCache: vi.fn(async () => undefined)
  }
  const w3Partition = {
    cookies: {
      get: vi.fn(async () => [
        {
          name: 'sso',
          value: 'session',
          domain: '.huawei.com',
          path: '/',
          secure: true,
          httpOnly: true
        }
      ])
    }
  }
  const loginPartition = {
    cookies: { set: vi.fn(async () => undefined) },
    clearStorageData: vi.fn(async () => undefined)
  }
  const login = {
    isDestroyed: () => loginDestroyed,
    destroy: () => {
      loginDestroyed = true
    },
    once: vi.fn(),
    loadURL: vi.fn(async () => {
      loginDestroyed = true
    }),
    webContents: {
      getURL: () => 'https://w3.huawei.com/',
      executeJavaScriptInIsolatedWorld: vi.fn(async () => false)
    }
  }
  return {
    accountPartition,
    w3Partition,
    loginPartition,
    login,
    partitionFor: (id: string) =>
      id.startsWith('monica-axodendron-login-')
        ? loginPartition
        : id === 'w3'
          ? w3Partition
          : accountPartition,
    resetLogin: () => {
      loginDestroyed = false
      login.loadURL.mockClear()
      login.webContents.executeJavaScriptInIsolatedWorld.mockClear()
    },
    proxyApply: vi.fn(async () => ({ source: 'settings' as const })),
    readSettings: vi.fn(() => ({ httpProxyUrl: 'http://first-proxy.example:8080' })),
    request: vi.fn(async (): Promise<AccountResponse> => ({ status: 0 })),
    readW3Status: vi.fn(
      async (): Promise<
        | { state: 'signed-in' | 'signed-out'; sessionPartition?: string }
        | { state: 'failed'; reason: 'proxy-auth-failed' }
      > => ({
        state: 'signed-out'
      })
    ),
    readW3LinkSubject: vi.fn(async (): Promise<string | undefined> => undefined),
    modelFetch: vi.fn(async (): Promise<Response> => new Response(null)),
    proxyAuthFetch: vi.fn(async (): Promise<Response> => new Response(null))
  }
})

vi.mock('electron', () => ({
  session: { fromPartition: (id: string) => harness.partitionFor(id) }
}))
vi.mock('../../orca-profiles/profile-index-store', () => ({
  ensureActiveOrcaProfile: () => ({ profile: { id: 'profile-a' } })
}))
vi.mock('../../ipc/w3-account-ipc', () => ({
  readW3StatusForAccountLink: () => harness.readW3Status()
}))
vi.mock('./axodendron-login-window', () => ({
  AXODENDRON_BASE: 'https://axodendron.example',
  W3_SIGN_IN_ORIGINS: new Set(['https://uniportal.huawei.com', 'https://login.huawei.com']),
  configureAxodendronSession: vi.fn(),
  createAxodendronWindow: () => harness.login,
  isAxodendronUrl: () => true,
  isAxodendronSignInNavigation: () => true
}))
vi.mock('./axodendron-account-identity', () => ({
  hasConfirmedAxodendronIdentityConflict: vi.fn(async () => false)
}))
vi.mock('./axodendron-account-request', () => ({
  createAxodendronAccountRequest: () => () => harness.request()
}))
vi.mock('../../w3-account/w3-account-link-subject', () => ({
  readW3LinkSubject: () => harness.readW3LinkSubject()
}))
vi.mock('../../network/proxy-settings', () => ({
  applyProxySettingsToSession: harness.proxyApply
}))
vi.mock('../../browser/network/execution-routes/browser-network-proxy-settings-source', () => ({
  readNetworkProxySettings: () => harness.readSettings()
}))
vi.mock('./axodendron-account-bridge', () => ({
  collectAxodendronCandidate: vi.fn(),
  installAxodendronBridge: vi.fn()
}))
vi.mock('../../network/http-client', () => ({
  getMainHttpClient: () => ({
    fetch: harness.modelFetch,
    fetchWithProxyAuthentication: harness.proxyAuthFetch
  })
}))

type ProviderKeyAccount = Pick<
  ReturnType<typeof createAxodendronAccount>,
  'generation' | 'status' | 'snapshot' | 'request' | 'markExpired'
>

function createAccount(overrides: Partial<ProviderKeyAccount> = {}): ProviderKeyAccount {
  return {
    generation: () => 1,
    status: vi.fn(async () => ({ kind: 'proxy-auth-failed' as const })),
    snapshot: () => ({ kind: 'proxy-auth-failed' as const }),
    request: vi.fn(async () => ({ status: 0 })),
    markExpired: vi.fn(),
    ...overrides
  }
}

function resetHarness() {
  harness.proxyApply.mockReset().mockResolvedValue({ source: 'settings' })
  harness.readSettings.mockReset().mockReturnValue({
    httpProxyUrl: 'http://first-proxy.example:8080'
  })
  harness.request.mockReset().mockResolvedValue({ status: 0 })
  harness.readW3Status.mockReset().mockResolvedValue({ state: 'signed-out' })
  harness.readW3LinkSubject.mockReset().mockResolvedValue(undefined)
  harness.w3Partition.cookies.get.mockClear()
  harness.loginPartition.cookies.set.mockClear()
  harness.loginPartition.clearStorageData.mockClear()
  harness.modelFetch.mockReset().mockResolvedValue(new Response(null))
  harness.proxyAuthFetch.mockReset().mockResolvedValue(new Response(null))
  harness.resetLogin()
}

async function expectStaleProxyFailuresIgnoredAfterSignOut() {
  let finishRequest: ((result: AccountResponse) => void) | undefined
  harness.request.mockReturnValueOnce(
    new Promise((resolve) => {
      finishRequest = resolve
    })
  )
  const account = createAxodendronAccount()
  const pendingStatus = account.status()

  await expect(account.signOut()).resolves.toEqual({ kind: 'signed-out' })
  finishRequest?.({ status: 0, proxyAuthenticationFailed: true })
  await expect(pendingStatus).resolves.toEqual({ kind: 'unavailable' })
  expect(account.snapshot()).toEqual({ kind: 'signed-out' })

  harness.request.mockReset().mockResolvedValue({
    status: 200,
    body: { user: { id: 'axodendron-user', username: 'person' } }
  })
  harness.readW3Status.mockReset().mockResolvedValue({
    state: 'signed-in',
    sessionPartition: 'w3'
  })
  let rejectSubject: ((error: Error) => void) | undefined
  harness.readW3LinkSubject.mockReturnValueOnce(
    new Promise<string | undefined>((_, reject) => {
      rejectSubject = reject
    })
  )
  const linkedAccount = createAxodendronAccount()
  const pendingLinkedStatus = linkedAccount.status()

  await vi.waitFor(() => expect(harness.readW3LinkSubject).toHaveBeenCalledTimes(1))
  await expect(linkedAccount.signOut()).resolves.toEqual({ kind: 'signed-out' })
  rejectSubject?.(new ProxyAuthenticationError())
  await expect(pendingLinkedStatus).resolves.toEqual({ kind: 'unavailable' })
  expect(linkedAccount.snapshot()).toEqual({ kind: 'signed-out' })
}

async function expectTemporaryLoginWaitsForProxy() {
  let resolveProxyReady: ((value: { source: 'settings' }) => void) | undefined
  const proxyReady = new Promise<{ source: 'settings' }>((resolve) => {
    resolveProxyReady = resolve
  })
  harness.proxyApply.mockReturnValueOnce(proxyReady)
  const pendingLogin = runAxodendronW3Login({
    signal: new AbortController().signal,
    w3Partition: session.fromPartition('w3'),
    readIdentity: async () => undefined
  })

  expect(harness.proxyApply).toHaveBeenCalledWith(harness.loginPartition, {
    httpProxyUrl: 'http://first-proxy.example:8080'
  })
  expect(harness.w3Partition.cookies.get).not.toHaveBeenCalled()
  expect(harness.login.loadURL).not.toHaveBeenCalled()
  resolveProxyReady?.({ source: 'settings' })
  await expect(pendingLogin).resolves.toEqual({ kind: 'cancelled' })
  expect(harness.login.loadURL).toHaveBeenCalledOnce()

  harness.proxyApply.mockClear()
  await applyProxyToAccountSessions({ httpProxyUrl: 'http://next-proxy.example:8080' })
  expect(harness.proxyApply).not.toHaveBeenCalledWith(harness.loginPartition, expect.anything())
}

describe('Axodendron proxy behavior', () => {
  beforeEach(resetHarness)

  it('applies the configured proxy policy and surfaces account proxy authentication failures', async () => {
    const account = createAxodendronAccount()
    await account.status()
    expect(harness.proxyApply).toHaveBeenCalledWith(harness.accountPartition, {
      httpProxyUrl: 'http://first-proxy.example:8080'
    })

    const updated: NetworkProxySettings = {
      httpProxyUrl: 'http://next-proxy.example:8080',
      httpProxyBypassRules: '*.huawei.com'
    }
    await applyProxyToAccountSessions(updated)
    expect(harness.proxyApply).toHaveBeenLastCalledWith(harness.accountPartition, updated)
    await applyProxyToAccountSessions({})
    expect(harness.proxyApply).toHaveBeenLastCalledWith(harness.accountPartition, {})

    const keys = createAxodendronProviderKeys(createAccount(), vi.fn())
    await keys.prepare(provider)
    expect(keys.current(provider.id).status).toBe('proxy-auth-failed')

    resetHarness()

    const authFailedAccount = createAccount({
      status: vi.fn(async () => ({ kind: 'signed-in' as const, name: 'User' })),
      request: vi.fn(async () => ({ status: 0, proxyAuthenticationFailed: true as const }))
    })
    const authFailedKeys = createAxodendronProviderKeys(authFailedAccount, vi.fn())

    await authFailedKeys.prepare(provider)
    expect(authFailedKeys.current(provider.id).status).toBe('proxy-auth-failed')
    await expectStaleProxyFailuresIgnoredAfterSignOut()

    resetHarness()

    harness.request.mockResolvedValue({
      status: 200,
      body: { user: { id: 'axodendron-user', username: 'person' } }
    })
    harness.readW3Status.mockResolvedValue({
      state: 'failed',
      reason: 'proxy-auth-failed'
    })
    const w3Account = createAxodendronAccount()
    await expect(w3Account.status()).resolves.toEqual({ kind: 'proxy-auth-failed' })
    expect(w3Account.snapshot()).toEqual({ kind: 'proxy-auth-failed' })
    expect(harness.readW3LinkSubject).not.toHaveBeenCalled()

    let finishW3Status:
      | ((status: { state: 'failed'; reason: 'proxy-auth-failed' }) => void)
      | undefined
    harness.readW3Status.mockReset().mockReturnValueOnce(
      new Promise<{ state: 'failed'; reason: 'proxy-auth-failed' }>((resolve) => {
        finishW3Status = resolve
      })
    )
    const staleAccount = createAxodendronAccount()
    const pendingStatus = staleAccount.status()
    await vi.waitFor(() => expect(harness.readW3Status).toHaveBeenCalledTimes(1))
    await expect(staleAccount.signOut()).resolves.toEqual({ kind: 'signed-out' })
    finishW3Status?.({ state: 'failed', reason: 'proxy-auth-failed' })
    await expect(pendingStatus).resolves.toEqual({ kind: 'unavailable' })
    expect(staleAccount.snapshot()).toEqual({ kind: 'signed-out' })
  })

  it('surfaces key, temporary-login, and model probe proxy failures without a direct retry', async () => {
    const account = createAccount({
      status: vi.fn(async () => ({ kind: 'signed-in' as const, name: 'User' })),
      request: vi
        .fn()
        .mockResolvedValueOnce({
          status: 200,
          body: {
            channels: [
              {
                channel_id: 'channel',
                channel_name: provider.name,
                provisioned_keys: [{ id: 'slot', credential_api_cluster: 'cluster' }]
              }
            ]
          }
        })
        .mockResolvedValueOnce({ status: 0, proxyAuthenticationFailed: true as const })
    })
    const keys = createAxodendronProviderKeys(account, vi.fn())

    await keys.prepare(provider)
    expect(keys.current(provider.id).status).toBe('proxy-auth-failed')
    expect(
      selectAxodendronSlot(
        {
          channels: [
            {
              channel_id: 'channel',
              channel_name: provider.name,
              provisioned_keys: [{ id: 'slot', credential_api_cluster: 'cluster' }]
            }
          ]
        },
        provider.name,
        provider.clusters
      )
    ).toEqual({ kind: 'ready', channel: 'channel', slot: 'slot', cluster: 'cluster' })
    expect(
      selectAxodendronSlot(
        {
          channels: [
            {
              channel_id: 'channel',
              channel_name: provider.name,
              provisioned_keys: [
                { id: 'slot-a', credential_api_cluster: 'cluster' },
                { id: 'slot-b', credential_api_cluster: 'cluster' }
              ]
            }
          ]
        },
        provider.name,
        provider.clusters
      )
    ).toEqual({ kind: 'failed' })

    const markExpired = vi.fn()
    const expiredAccount = createAccount({
      status: vi.fn(async () => ({ kind: 'signed-in' as const, name: 'User' })),
      request: vi
        .fn()
        .mockResolvedValueOnce({
          status: 200,
          body: {
            channels: [
              {
                channel_id: 'channel',
                channel_name: provider.name,
                provisioned_keys: [{ id: 'slot', credential_api_cluster: 'cluster' }]
              }
            ]
          }
        })
        .mockResolvedValueOnce({ status: 401 }),
      markExpired
    })
    const expiredKeys = createAxodendronProviderKeys(expiredAccount, vi.fn())
    await expiredKeys.prepare(provider)
    expect(markExpired).toHaveBeenCalledOnce()
    expect(expiredKeys.current(provider.id).status).toBe('expired')

    await expectTemporaryLoginWaitsForProxy()
    harness.proxyAuthFetch.mockRejectedValueOnce(new ProxyAuthenticationError())
    await expect(
      probeModelEndpoint(
        { protocol: 'openai-chat', baseUrl: 'https://models.example/v1' },
        'provider-key'
      )
    ).resolves.toEqual({ kind: 'proxy-auth-failed' })
    expect(harness.proxyAuthFetch).toHaveBeenCalledOnce()
    expect(harness.modelFetch).not.toHaveBeenCalled()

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
