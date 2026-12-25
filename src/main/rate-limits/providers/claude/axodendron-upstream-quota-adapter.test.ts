import { describe, expect, it, vi } from 'vitest'
import { createAxodendronClaudeUpstreamQuotaResolver } from '../../../workbench/agent-model-connection/axodendron-upstream-quota'

const provider = {
  name: 'AI PDU Coding',
  clusters: ['AI PDU', '内部-黄区'],
  anthropicBaseUrl: 'https://api.maas.gts.huawei.com/internal'
}

const listing = {
  channels: [
    {
      channel_id: 'channel-1',
      channel_name: 'AI PDU Coding',
      provisioned_keys: [{ id: 'key-1', credential_api_cluster: 'AI PDU' }]
    }
  ]
}

type ResolverAccount = Parameters<typeof createAxodendronClaudeUpstreamQuotaResolver>[0]

function fakeAccount() {
  const status = vi
    .fn<ResolverAccount['status']>()
    .mockResolvedValue({ kind: 'signed-in', name: 'Tester' })
  const request = vi.fn<ResolverAccount['request']>().mockResolvedValue({ status: 0 })
  const markExpired = vi.fn<ResolverAccount['markExpired']>()
  const generation = vi.fn<ResolverAccount['generation']>().mockReturnValue(7)
  const account: ResolverAccount = { status, request, markExpired, generation }
  return { account, status, request, markExpired, generation }
}

describe('axodendron Claude upstream quota adapter', () => {
  it('uses the existing gateway session and maps success, auth, network, and account changes', async () => {
    const account = fakeAccount()
    const resolver = createAxodendronClaudeUpstreamQuotaResolver(account.account, [provider])

    expect(await resolver({ anthropicBaseUrl: 'https://custom.example/v1' })).toEqual({
      status: 'not-applicable'
    })
    expect(account.status).not.toHaveBeenCalled()
    expect(account.request).not.toHaveBeenCalled()

    account.request.mockImplementation(async (path: string) =>
      path.endsWith('/upstream-usage')
        ? {
            status: 200,
            body: {
              channels: [
                {
                  channel_id: 'channel-1',
                  clusters: [
                    {
                      credential_api_cluster: 'AI PDU',
                      quota: {
                        enabled: true,
                        used_quota: 12,
                        daily_quota: 50,
                        usage_percent: 24
                      }
                    }
                  ]
                }
              ]
            }
          }
        : { status: 200, body: listing }
    )
    const ok = await resolver({
      anthropicBaseUrl: 'https://api.maas.gts.huawei.com/internal/'
    })
    expect(ok).toEqual({
      status: 'ok',
      quota: { source: 'AI PDU Coding', scope: 'AI PDU', used: 12, limit: 50, usedPercent: 24 }
    })
    expect(account.request.mock.calls.map(([path]) => path)).toEqual([
      '/api/workspace/byok',
      '/api/workspace/byok/upstream-usage'
    ])

    account.status.mockResolvedValue({ kind: 'signed-out' })
    expect(await resolver({ anthropicBaseUrl: provider.anthropicBaseUrl })).toMatchObject({
      status: 'error',
      reason: 'signed-out'
    })
    account.status.mockResolvedValue({ kind: 'signed-out', expired: true })
    expect(await resolver({ anthropicBaseUrl: provider.anthropicBaseUrl })).toMatchObject({
      status: 'error',
      reason: 'auth'
    })

    account.status.mockResolvedValue({ kind: 'signed-in', name: 'Tester' })
    account.request.mockImplementation(async (path: string) =>
      path.endsWith('/upstream-usage') ? { status: 401 } : { status: 200, body: listing }
    )
    expect(await resolver({ anthropicBaseUrl: provider.anthropicBaseUrl })).toMatchObject({
      status: 'error',
      reason: 'auth'
    })
    expect(account.markExpired).toHaveBeenCalledWith(7)

    account.request.mockResolvedValue({ status: 0 })
    expect(await resolver({ anthropicBaseUrl: provider.anthropicBaseUrl })).toMatchObject({
      status: 'error',
      reason: 'network'
    })

    account.request.mockResolvedValue({ status: 0, timedOut: true })
    expect(await resolver({ anthropicBaseUrl: provider.anthropicBaseUrl })).toMatchObject({
      status: 'error',
      reason: 'network',
      message: 'Upstream quota request timed out (35s)'
    })

    account.request.mockResolvedValue({ status: 0, error: 'net::ERR_CONNECTION_REFUSED' })
    expect(await resolver({ anthropicBaseUrl: provider.anthropicBaseUrl })).toMatchObject({
      status: 'error',
      reason: 'network',
      message: 'Could not reach provider gateway: net::ERR_CONNECTION_REFUSED'
    })

    account.request.mockResolvedValue({ status: 429 })
    expect(await resolver({ anthropicBaseUrl: provider.anthropicBaseUrl })).toMatchObject({
      status: 'error',
      reason: 'server',
      message: 'Upstream quota request rate limited (HTTP 429)'
    })

    account.request.mockResolvedValue({ status: 502 })
    expect(await resolver({ anthropicBaseUrl: provider.anthropicBaseUrl })).toMatchObject({
      status: 'error',
      reason: 'server',
      message: 'Provider gateway returned HTTP 502 for upstream quota'
    })

    account.request.mockImplementation(async (path: string) => {
      if (path.endsWith('/upstream-usage')) {
        account.generation.mockReturnValue(8)
      }
      return { status: 200, body: path.endsWith('/upstream-usage') ? { channels: [] } : listing }
    })
    expect(await resolver({ anthropicBaseUrl: provider.anthropicBaseUrl })).toMatchObject({
      status: 'error',
      reason: 'account-changed'
    })
  })
})
