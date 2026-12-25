import { beforeEach, expect, it, vi } from 'vitest'
import { createAxodendronAccount } from './axodendron-account'

const harness = vi.hoisted(() => {
  const partition = {
    clearStorageData: vi.fn(async () => undefined),
    clearCache: vi.fn(async () => undefined)
  }
  const proxyAuthenticationError = new Error('proxy authentication failed')
  return {
    profileId: 'profile-a',
    partition,
    proxyAuthenticationError,
    request: vi.fn(
      async (): Promise<{ status: number; body?: unknown; proxyAuthenticationFailed?: true }> => ({
        status: 0
      })
    ),
    readW3Status: vi.fn(
      async (): Promise<{ state: 'signed-in' | 'signed-out'; sessionPartition?: string }> => ({
        state: 'signed-out'
      })
    ),
    readW3LinkSubject: vi.fn(async (): Promise<string | undefined> => undefined)
  }
})

vi.mock('electron', () => ({
  session: { fromPartition: () => harness.partition }
}))
vi.mock('../../orca-profiles/profile-index-store', () => ({
  ensureActiveOrcaProfile: () => ({ profile: { id: harness.profileId } })
}))
vi.mock('../../ipc/w3-account-ipc', () => ({
  readW3StatusForAccountLink: () => harness.readW3Status()
}))
vi.mock('./axodendron-login-window', () => ({
  AXODENDRON_BASE: 'https://axodendron.example',
  configureAxodendronSession: vi.fn(),
  createAxodendronWindow: vi.fn(),
  isAxodendronUrl: () => true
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
vi.mock('./account-proxy-session-registry', () => ({
  registerAccountProxySession: () => ({ ready: Promise.resolve(), dispose: vi.fn() })
}))
vi.mock('../../network/electron-proxy-credentials', () => ({
  isProxyAuthenticationError: (error: unknown) => error === harness.proxyAuthenticationError
}))
vi.mock('../../network/proxy-settings', () => ({ applyProxySettingsToSession: vi.fn() }))
vi.mock('../../browser/network/execution-routes/browser-network-proxy-settings-source', () => ({
  readNetworkProxySettings: () => ({})
}))
vi.mock('./axodendron-account-bridge', () => ({
  collectAxodendronCandidate: vi.fn(),
  installAxodendronBridge: vi.fn()
}))
vi.mock('./axodendron-w3-login', () => ({ runAxodendronW3Login: vi.fn() }))

beforeEach(() => {
  harness.profileId = 'profile-a'
  harness.partition.clearStorageData.mockClear()
  harness.partition.clearCache.mockClear()
  harness.request.mockReset()
  harness.request.mockResolvedValue({ status: 0 })
  harness.readW3Status.mockReset()
  harness.readW3Status.mockResolvedValue({ state: 'signed-out' })
  harness.readW3LinkSubject.mockReset()
  harness.readW3LinkSubject.mockResolvedValue(undefined)
})

it('does not publish a proxy failure from an Axodendron read that completed after sign out', async () => {
  let finishRequest: ((value: { status: number; proxyAuthenticationFailed?: true }) => void) | undefined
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
})

it('does not publish a stale W3 subject proxy failure after sign out', async () => {
  harness.request.mockResolvedValueOnce({
    status: 200,
    body: { user: { id: 'axodendron-user', username: 'person' } }
  })
  harness.readW3Status.mockResolvedValueOnce({ state: 'signed-in', sessionPartition: 'w3' })
  let rejectSubject: ((error: Error) => void) | undefined
  harness.readW3LinkSubject.mockReturnValueOnce(
    new Promise((_, reject) => {
      rejectSubject = reject
    })
  )
  const account = createAxodendronAccount()
  const pendingStatus = account.status()

  await vi.waitFor(() => expect(harness.readW3LinkSubject).toHaveBeenCalledTimes(1))
  await expect(account.signOut()).resolves.toEqual({ kind: 'signed-out' })
  rejectSubject?.(harness.proxyAuthenticationError)

  await expect(pendingStatus).resolves.toEqual({ kind: 'unavailable' })
  expect(account.snapshot()).toEqual({ kind: 'signed-out' })
})
