import type { UpstreamQuota } from '../../../../../shared/agent-usage/rate-limits/rate-limit-types'
import {
  formatUpstreamQuotaAmount,
  getUpstreamQuotaRemaining
} from '../../../../../shared/agent-usage/upstream-quota/upstream-quota-format'
import type { Translate } from '@/i18n/use-translate'

export function formatUpstreamQuotaScope(quota: UpstreamQuota): string {
  return quota.scope ? `${quota.source} · ${quota.scope}` : quota.source
}

/** "3,000/5,000 left" or "12 used · no cap"; quota units come from the provider, never tokens/currency. */
export function formatUpstreamQuotaCompact(
  quota: UpstreamQuota,
  t: Translate,
  locale = 'en-US'
): string {
  if (quota.limit === null) {
    return t('auto.components.status.bar.upstreamQuota.compactUncapped', '{{used}} used · no cap', {
      used: formatUpstreamQuotaAmount(quota.used, locale)
    })
  }
  const remaining = getUpstreamQuotaRemaining(quota) ?? 0
  return t(
    'auto.components.status.bar.upstreamQuota.compactCapped',
    '{{remaining}}/{{limit}} left',
    {
      remaining: formatUpstreamQuotaAmount(remaining, locale),
      limit: formatUpstreamQuotaAmount(quota.limit, locale)
    }
  )
}

export function formatUpstreamQuotaUsed(
  quota: UpstreamQuota,
  t: Translate,
  locale = 'en-US'
): string {
  return t('auto.components.status.bar.upstreamQuota.usedValue', '{{used}} used', {
    used: formatUpstreamQuotaAmount(quota.used, locale)
  })
}

export function formatUpstreamQuotaRemainingLine(
  quota: UpstreamQuota,
  t: Translate,
  locale = 'en-US'
): string {
  if (quota.limit === null) {
    return t('auto.components.status.bar.upstreamQuota.noDailyCap', 'No daily cap')
  }
  const remaining = getUpstreamQuotaRemaining(quota) ?? 0
  return t(
    'auto.components.status.bar.upstreamQuota.remainingPair',
    '{{remaining}} of {{limit}} left',
    {
      remaining: formatUpstreamQuotaAmount(remaining, locale),
      limit: formatUpstreamQuotaAmount(quota.limit, locale)
    }
  )
}

export function formatUpstreamQuotaUnitNote(t: Translate): string {
  return t(
    'auto.components.status.bar.upstreamQuota.unitNote',
    'Provider-reported quota units, not local tokens'
  )
}
