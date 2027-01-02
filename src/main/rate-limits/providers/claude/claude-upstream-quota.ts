import { z } from 'zod'
import { lazyZodSchema } from '../../../../shared/schema/lazy-zod-schema'
import type {
  ProviderRateLimits,
  UpstreamQuota,
  UpstreamQuotaError,
  UsageRateLimitFailureKind,
  UsageRateLimitMetadata
} from '../../../../shared/agent-usage/rate-limits/rate-limit-types'
import { CLAUDE_NON_SUBSCRIPTION_USAGE_MESSAGE, makeClaudeUsageResult } from './claude-usage-result'

const QuotaSchema = lazyZodSchema(() =>
  z.object({
    usage_percent: z.number().finite().nullable().optional(),
    used_quota: z.number().finite().nonnegative(),
    daily_quota: z.number().finite().nonnegative().nullable().optional(),
    enabled: z.boolean()
  })
)

const ClusterSchema = lazyZodSchema(() =>
  z.object({
    credential_api_cluster: z.string().min(1),
    quota: QuotaSchema.optional()
  })
)

const ChannelSchema = lazyZodSchema(() =>
  z.object({
    channel_id: z.string().min(1),
    quota: QuotaSchema.optional(),
    clusters: z.array(ClusterSchema).optional()
  })
)

const UsageSchema = lazyZodSchema(() =>
  z.object({
    channels: z.array(ChannelSchema)
  })
)

type WorkspaceQuotaEntry = {
  enabled: boolean
  quota: Pick<UpstreamQuota, 'used' | 'limit' | 'usedPercent'>
}

export type WorkspaceUpstreamUsageChannel = {
  channelId: string
  quota: WorkspaceQuotaEntry | null
  clusters: { cluster: string; quota: WorkspaceQuotaEntry | null }[]
}

export type WorkspaceUpstreamUsage = {
  channels: WorkspaceUpstreamUsageChannel[]
}

function normalizeEntry(
  entry: z.infer<typeof QuotaSchema> | undefined
): WorkspaceQuotaEntry | null {
  if (!entry) {
    return null
  }
  const limit = entry.daily_quota ?? null
  const used = entry.used_quota
  // Null daily_quota means uncapped (not zero); percent is only meaningful with a cap.
  const usedPercent =
    limit === null ? null : (entry.usage_percent ?? (limit > 0 ? (used / limit) * 100 : 0))
  return { enabled: entry.enabled, quota: { used, limit, usedPercent } }
}

/** Parse `/api/workspace/byok/upstream-usage`; invalid payloads fail instead of becoming zero. */
export function parseWorkspaceUpstreamUsage(payload: unknown): WorkspaceUpstreamUsage | null {
  const parsed = UsageSchema.safeParse(payload)
  if (!parsed.success) {
    return null
  }
  return {
    channels: parsed.data.channels.map((channel) => ({
      channelId: channel.channel_id,
      quota: normalizeEntry(channel.quota),
      clusters: (channel.clusters ?? []).map((cluster) => ({
        cluster: cluster.credential_api_cluster,
        quota: normalizeEntry(cluster.quota)
      }))
    }))
  }
}

export type WorkspaceQuotaSelection =
  | { status: 'ok'; quota: UpstreamQuota }
  | { status: 'missing' }
  | { status: 'no-quota' }

/**
 * Pick the quota for the provisioned key's cluster. Mirrors the gateway UI: prefer an enabled
 * cluster quota, fall back to the channel aggregate only when no cluster quota is enabled.
 */
export function selectWorkspaceUpstreamQuota(
  usage: WorkspaceUpstreamUsage,
  target: { channelId: string; channelName: string; cluster: string | null }
): WorkspaceQuotaSelection {
  const channel = usage.channels.find((candidate) => candidate.channelId === target.channelId)
  if (!channel) {
    return { status: 'missing' }
  }
  const clusterEntry = target.cluster
    ? channel.clusters.find((candidate) => candidate.cluster === target.cluster)
    : undefined
  if (clusterEntry?.quota?.enabled && target.cluster) {
    return {
      status: 'ok',
      quota: { source: target.channelName, scope: target.cluster, ...clusterEntry.quota.quota }
    }
  }
  const anyEnabledCluster = channel.clusters.some((candidate) => candidate.quota?.enabled)
  if (anyEnabledCluster) {
    // The provider reports per-cluster quotas and this key's cluster has none enabled; do not
    // borrow another cluster's aggregate or invent zero.
    return { status: 'no-quota' }
  }
  if (channel.quota?.enabled) {
    return {
      status: 'ok',
      quota: { source: target.channelName, scope: null, ...channel.quota.quota }
    }
  }
  return { status: 'no-quota' }
}

export type ClaudeUpstreamQuotaResolution =
  | { status: 'ok'; quota: UpstreamQuota }
  | { status: 'not-applicable' }
  | {
      status: 'error'
      reason: UpstreamQuotaError
      failureKind: UsageRateLimitFailureKind
      message: string
    }

export type ClaudeUpstreamQuotaResolver = (options: {
  anthropicBaseUrl: string
  signal?: AbortSignal
}) => Promise<ClaudeUpstreamQuotaResolution>

export const CLAUDE_UPSTREAM_QUOTA_FAILURE_MESSAGES: Record<UpstreamQuotaError, string> = {
  'signed-out': 'Sign in to Jianmu to read upstream quota',
  auth: 'Jianmu sign-in expired — sign in again to read upstream quota',
  'account-changed': 'Jianmu account changed while reading upstream quota',
  'proxy-auth-failed': 'Proxy authentication failed. Check the proxy username and password.',
  network: 'Could not reach the provider gateway to read upstream quota',
  server: 'Provider gateway could not return upstream quota',
  parse: 'Provider returned an unreadable upstream quota response',
  'no-quota': 'Provider has not enabled upstream quota for this channel',
  'no-channel': 'No matching provider channel or provisioned key for upstream quota',
  unavailable: 'Upstream quota is unavailable right now'
}

function failureKindFor(reason: UpstreamQuotaError): UsageRateLimitFailureKind {
  if (reason === 'network' || reason === 'server' || reason === 'parse') {
    return reason
  }
  if (reason === 'proxy-auth-failed') {
    return 'network'
  }
  return 'usage-unavailable'
}

export function claudeUpstreamQuotaFailure(
  reason: UpstreamQuotaError,
  message = CLAUDE_UPSTREAM_QUOTA_FAILURE_MESSAGES[reason]
): ClaudeUpstreamQuotaResolution {
  return { status: 'error', reason, failureKind: failureKindFor(reason), message }
}

/** Build the Claude reading for an API-key/endpoint setup from the upstream quota resolution. */
export function buildClaudeNonSubscriptionReading(
  metadata: UsageRateLimitMetadata,
  resolution: ClaudeUpstreamQuotaResolution
): ProviderRateLimits {
  const { failureKind: _failureKind, upstreamQuotaError: _quotaError, ...rest } = metadata
  const base: UsageRateLimitMetadata = {
    ...rest,
    attemptedSources: [],
    apiKeyBilling: true
  }
  if (resolution.status === 'ok') {
    return {
      ...makeClaudeUsageResult('ok', null, base),
      upstreamQuota: resolution.quota
    }
  }
  if (resolution.status === 'not-applicable') {
    return makeClaudeUsageResult('error', CLAUDE_NON_SUBSCRIPTION_USAGE_MESSAGE, {
      ...base,
      failureKind: 'usage-unavailable'
    })
  }
  return makeClaudeUsageResult('error', resolution.message, {
    ...base,
    failureKind: resolution.failureKind,
    upstreamQuotaError: resolution.reason
  })
}
