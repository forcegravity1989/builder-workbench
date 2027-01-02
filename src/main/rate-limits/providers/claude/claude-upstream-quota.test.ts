import { describe, expect, it } from 'vitest'
import {
  formatUpstreamQuotaAmount,
  getUpstreamQuotaRemaining,
  normalizeAnthropicBaseUrl
} from '../../../../shared/agent-usage/upstream-quota/upstream-quota-format'
import {
  buildClaudeNonSubscriptionReading,
  claudeUpstreamQuotaFailure,
  parseWorkspaceUpstreamUsage,
  selectWorkspaceUpstreamQuota
} from './claude-upstream-quota'
import { CLAUDE_NON_SUBSCRIPTION_USAGE_MESSAGE } from './claude-usage-result'

const metadata = { credentialSource: 'settings', authProvenance: 'system' }

describe('claude upstream quota protocol', () => {
  it('normalizes Anthropic base URLs and rejects invalid or credential-bearing URLs', () => {
    expect(normalizeAnthropicBaseUrl('https://api.maas.gts.huawei.com/internal/')).toBe(
      'https://api.maas.gts.huawei.com/internal'
    )
    expect(normalizeAnthropicBaseUrl('https://api.maas.gts.huawei.com/internal/v1')).toBe(
      'https://api.maas.gts.huawei.com/internal'
    )
    expect(normalizeAnthropicBaseUrl('https://user:pass@gw.example/internal')).toBeNull()
    expect(normalizeAnthropicBaseUrl('ftp://gw.example/internal')).toBeNull()
    expect(normalizeAnthropicBaseUrl('not a url')).toBeNull()
    expect(normalizeAnthropicBaseUrl('   ')).toBeNull()
  })

  it('selects the enabled cluster quota, then falls back to the channel aggregate', () => {
    const usage = parseWorkspaceUpstreamUsage({
      channels: [
        {
          channel_id: 'channel-1',
          quota: {
            enabled: true,
            used_quota: 15,
            daily_quota: 100,
            usage_percent: 15
          },
          clusters: [
            {
              credential_api_cluster: 'AI PDU',
              quota: { enabled: true, used_quota: 12, daily_quota: 50, usage_percent: 24 }
            }
          ]
        },
        {
          channel_id: 'channel-2',
          quota: { enabled: true, used_quota: 7, daily_quota: 20, usage_percent: null }
        }
      ]
    })
    expect(usage).not.toBeNull()
    expect(
      selectWorkspaceUpstreamQuota(usage!, {
        channelId: 'channel-1',
        channelName: 'AI PDU Coding',
        cluster: 'AI PDU'
      })
    ).toEqual({
      status: 'ok',
      quota: { source: 'AI PDU Coding', scope: 'AI PDU', used: 12, limit: 50, usedPercent: 24 }
    })
    expect(
      selectWorkspaceUpstreamQuota(usage!, {
        channelId: 'channel-2',
        channelName: 'AI PDU Coding',
        cluster: 'AI PDU'
      })
    ).toEqual({
      status: 'ok',
      quota: { source: 'AI PDU Coding', scope: null, used: 7, limit: 20, usedPercent: 35 }
    })
  })

  it('treats null daily_quota as uncapped and never borrows another cluster or invents zero', () => {
    const usage = parseWorkspaceUpstreamUsage({
      channels: [
        {
          channel_id: 'channel-1',
          quota: { enabled: true, used_quota: 5, daily_quota: null, usage_percent: null },
          clusters: [
            {
              credential_api_cluster: 'AI PDU',
              quota: { enabled: true, used_quota: 3, daily_quota: null, usage_percent: 50 }
            },
            {
              credential_api_cluster: '内部-黄区',
              quota: { enabled: true, used_quota: 1, daily_quota: 10, usage_percent: 10 }
            }
          ]
        }
      ]
    })
    expect(usage).not.toBeNull()
    expect(
      selectWorkspaceUpstreamQuota(usage!, {
        channelId: 'channel-1',
        channelName: 'AI PDU Coding',
        cluster: 'AI PDU'
      })
    ).toEqual({
      status: 'ok',
      quota: { source: 'AI PDU Coding', scope: 'AI PDU', used: 3, limit: null, usedPercent: null }
    })
    expect(
      selectWorkspaceUpstreamQuota(usage!, {
        channelId: 'channel-1',
        channelName: 'AI PDU Coding',
        cluster: 'missing-cluster'
      })
    ).toEqual({ status: 'no-quota' })
    expect(
      selectWorkspaceUpstreamQuota(usage!, {
        channelId: 'missing-channel',
        channelName: 'AI PDU Coding',
        cluster: 'AI PDU'
      })
    ).toEqual({ status: 'missing' })

    const uncapped = selectWorkspaceUpstreamQuota(usage!, {
      channelId: 'channel-1',
      channelName: 'AI PDU Coding',
      cluster: 'AI PDU'
    })
    expect(uncapped.status === 'ok' && getUpstreamQuotaRemaining(uncapped.quota)).toBeNull()
    expect(formatUpstreamQuotaAmount(1234.5)).toBe('1,234.5')
  })

  it('builds API-key readings with quota or explicit errors, keeping legacy copy without a resolver', () => {
    const ok = buildClaudeNonSubscriptionReading(metadata, {
      status: 'ok',
      quota: { source: 'AI PDU Coding', scope: 'AI PDU', used: 12, limit: 50, usedPercent: 24 }
    })
    expect(ok.status).toBe('ok')
    expect(ok.error).toBeNull()
    expect(ok.upstreamQuota).toEqual({
      source: 'AI PDU Coding',
      scope: 'AI PDU',
      used: 12,
      limit: 50,
      usedPercent: 24
    })
    expect(ok.usageMetadata?.apiKeyBilling).toBe(true)
    expect(ok.usageMetadata?.failureKind).toBeUndefined()
    expect(ok.usageMetadata?.upstreamQuotaError).toBeUndefined()

    const legacy = buildClaudeNonSubscriptionReading(metadata, { status: 'not-applicable' })
    expect(legacy.status).toBe('error')
    expect(legacy.error).toBe(CLAUDE_NON_SUBSCRIPTION_USAGE_MESSAGE)
    expect(legacy.usageMetadata?.failureKind).toBe('usage-unavailable')
    expect(legacy.usageMetadata?.apiKeyBilling).toBe(true)
    expect(legacy.upstreamQuota).toBeUndefined()

    for (const [reason, failureKind] of [
      ['auth', 'usage-unavailable'],
      ['proxy-auth-failed', 'network'],
      ['network', 'network'],
      ['server', 'server'],
      ['parse', 'parse'],
      ['no-quota', 'usage-unavailable']
    ] as const) {
      const failed = buildClaudeNonSubscriptionReading(metadata, claudeUpstreamQuotaFailure(reason))
      expect(failed.status).toBe('error')
      expect(failed.error).toBeTruthy()
      expect(failed.usageMetadata?.upstreamQuotaError).toBe(reason)
      expect(failed.usageMetadata?.failureKind).toBe(failureKind)
      expect(failed.usageMetadata?.apiKeyBilling).toBe(true)
      expect(failed.upstreamQuota).toBeUndefined()
    }
  })
})
