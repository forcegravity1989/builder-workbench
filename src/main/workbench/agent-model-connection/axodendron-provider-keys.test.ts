import { describe, expect, it, vi } from 'vitest'
import { createAxodendronProviderKeys } from './axodendron-provider-keys'

const provider = { id: 'provider-id', name: 'Provider', clusters: ['cluster'] }

function createAccount(overrides: Record<string, unknown> = {}) {
  return {
    generation: () => 1,
    status: vi.fn(async () => ({ kind: 'proxy-auth-failed' as const })),
    snapshot: () => ({ kind: 'proxy-auth-failed' as const }),
    request: vi.fn(async () => ({ status: 0 })),
    markExpired: vi.fn(),
    ...overrides
  }
}

describe('Axodendron provider key proxy authentication', () => {
  it('surfaces a proxy authentication failure from account status', async () => {
    const account = createAccount()
    const keys = createAxodendronProviderKeys(account as never, vi.fn())

    await keys.prepare(provider)

    expect(keys.current(provider.id).status).toBe('proxy-auth-failed')
    expect(account.request).not.toHaveBeenCalled()
  })

  it('surfaces a proxy authentication failure from the account API', async () => {
    const account = createAccount({
      status: vi.fn(async () => ({ kind: 'signed-in' as const, name: 'User' })),
      request: vi.fn(async () => ({ status: 0, proxyAuthenticationFailed: true as const }))
    })
    const keys = createAxodendronProviderKeys(account as never, vi.fn())

    await keys.prepare(provider)

    expect(keys.current(provider.id).status).toBe('proxy-auth-failed')
  })

  it('surfaces a proxy authentication failure while reading the provider key', async () => {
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
    const keys = createAxodendronProviderKeys(account as never, vi.fn())

    await keys.prepare(provider)

    expect(keys.current(provider.id).status).toBe('proxy-auth-failed')
  })
})
