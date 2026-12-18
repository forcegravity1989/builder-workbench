import { describe, expect, it, vi } from 'vitest'
import type { JianmuAccountStatus } from '../../../shared/workbench/agent-model-connection'
import { createJianmuProviderKeys } from './jianmu-provider-keys'

const providers = [
  { id: 'provider-a', name: 'Provider A', clusters: ['cluster-a'] },
  { id: 'provider-b', name: 'Provider B', clusters: ['cluster-b'] }
] as const

describe('Jianmu provider keys', () => {
  it('expires the account when plaintext retrieval returns 401', async () => {
    let generation = 1
    let status: JianmuAccountStatus = { kind: 'signed-in', name: 'Builder' }
    const markExpired = vi.fn((owner: number) => {
      if (owner === generation) {
        generation++
        status = { kind: 'signed-out', expired: true }
      }
    })
    const account = {
      generation: () => generation,
      status: async () => status,
      snapshot: () => status,
      request: async (path: string) => {
        if (path === '/api/workspace/byok') {
          return {
            status: 200,
            body: {
              channels: providers.map((provider) => ({
                channel_id: `${provider.id}-channel`,
                channel_name: provider.name,
                provisioned_keys: [
                  { id: `${provider.id}-slot`, credential_api_cluster: provider.clusters[0] }
                ]
              }))
            }
          }
        }
        if (path.includes('/provider-a-channel/plaintext')) {
          return { status: 200, body: { plaintext: 'provider-a-secret' } }
        }
        return { status: 401 }
      },
      markExpired
    }
    const keys = createJianmuProviderKeys(account, () => undefined)

    await keys.prepare(providers[0])
    expect(keys.current(providers[0].id)).toMatchObject({ status: 'ready', key: 'provider-a-secret' })

    await keys.prepare(providers[1])

    expect(markExpired).toHaveBeenCalledWith(1)
    expect(keys.prepared(providers[0].id)).toBeUndefined()
    expect(keys.current(providers[0].id)).toMatchObject({ status: 'expired', key: null })
  })
})
