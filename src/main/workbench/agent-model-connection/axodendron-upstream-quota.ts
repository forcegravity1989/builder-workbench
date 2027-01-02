import { normalizeAnthropicBaseUrl } from '../../../shared/agent-usage/upstream-quota/upstream-quota-format'
import {
  claudeUpstreamQuotaFailure,
  parseWorkspaceUpstreamUsage,
  selectWorkspaceUpstreamQuota,
  type ClaudeUpstreamQuotaResolver
} from '../../rate-limits/providers/claude/claude-upstream-quota'
import type { createAxodendronAccount } from './axodendron-account'
import { AXODENDRON_BYOK_REQUEST_TIMEOUT_MS } from './axodendron-account-request'
import { selectAxodendronSlot } from './axodendron-provider-keys'

const UPSTREAM_QUOTA_TIMEOUT_SECONDS = Math.round(AXODENDRON_BYOK_REQUEST_TIMEOUT_MS / 1000)

export type AxodendronUpstreamQuotaProvider = {
  name: string
  clusters: readonly string[]
  anthropicBaseUrl: string
}

export const AXODENDRON_UPSTREAM_USAGE_PATH = '/api/workspace/byok/upstream-usage'

/**
 * Read the gateway's provider-reported daily quota for a built-in Claude endpoint. Only the
 * existing Axodendron session is used; provider API keys are never read or sent anywhere.
 */
export function createAxodendronClaudeUpstreamQuotaResolver(
  account: Pick<
    ReturnType<typeof createAxodendronAccount>,
    'generation' | 'status' | 'request' | 'markExpired'
  >,
  providers: readonly AxodendronUpstreamQuotaProvider[]
): ClaudeUpstreamQuotaResolver {
  return async ({ anthropicBaseUrl, signal }) => {
    const requested = normalizeAnthropicBaseUrl(anthropicBaseUrl)
    const provider = requested
      ? providers.find(
          (candidate) => normalizeAnthropicBaseUrl(candidate.anthropicBaseUrl) === requested
        )
      : undefined
    if (!provider) {
      return { status: 'not-applicable' }
    }
    const status = await account.status()
    if (signal?.aborted) {
      return claudeUpstreamQuotaFailure('unavailable')
    }
    if (status.kind === 'signed-out') {
      return claudeUpstreamQuotaFailure(status.expired ? 'auth' : 'signed-out')
    }
    if (status.kind === 'proxy-auth-failed') {
      return claudeUpstreamQuotaFailure('proxy-auth-failed')
    }
    if (status.kind !== 'signed-in') {
      return claudeUpstreamQuotaFailure('unavailable')
    }
    const owner = account.generation()
    const [listing, usage] = await Promise.all([
      account.request('/api/workspace/byok', undefined, signal),
      account.request(AXODENDRON_UPSTREAM_USAGE_PATH, undefined, signal)
    ])
    if (account.generation() !== owner) {
      return claudeUpstreamQuotaFailure('account-changed')
    }
    if (listing.status === 401 || usage.status === 401) {
      account.markExpired(owner)
      return claudeUpstreamQuotaFailure('auth')
    }
    if (listing.proxyAuthenticationFailed || usage.proxyAuthenticationFailed) {
      return claudeUpstreamQuotaFailure('proxy-auth-failed')
    }
    if (listing.status === 0 || usage.status === 0) {
      if (listing.timedOut || usage.timedOut) {
        return claudeUpstreamQuotaFailure(
          'network',
          `Upstream quota request timed out (${UPSTREAM_QUOTA_TIMEOUT_SECONDS}s)`
        )
      }
      const detail = listing.status === 0 ? listing.error : usage.error
      return detail
        ? claudeUpstreamQuotaFailure('network', `Could not reach provider gateway: ${detail}`)
        : claudeUpstreamQuotaFailure('network')
    }
    if (listing.status !== 200 || usage.status !== 200) {
      const badStatus = listing.status !== 200 ? listing.status : usage.status
      if (badStatus === 429) {
        return claudeUpstreamQuotaFailure(
          'server',
          'Upstream quota request rate limited (HTTP 429)'
        )
      }
      return claudeUpstreamQuotaFailure(
        'server',
        `Provider gateway returned HTTP ${badStatus} for upstream quota`
      )
    }
    const slot = selectAxodendronSlot(listing.body, provider.name, provider.clusters)
    if (slot.kind === 'failed') {
      return claudeUpstreamQuotaFailure('parse')
    }
    if (slot.kind === 'unassigned') {
      return claudeUpstreamQuotaFailure('no-channel')
    }
    const parsed = parseWorkspaceUpstreamUsage(usage.body)
    if (!parsed) {
      return claudeUpstreamQuotaFailure('parse')
    }
    const selected = selectWorkspaceUpstreamQuota(parsed, {
      channelId: slot.channel,
      channelName: provider.name,
      cluster: slot.cluster
    })
    if (selected.status === 'missing') {
      return claudeUpstreamQuotaFailure('no-channel')
    }
    if (selected.status === 'no-quota') {
      return claudeUpstreamQuotaFailure('no-quota')
    }
    return { status: 'ok', quota: selected.quota }
  }
}
