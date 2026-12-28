import type {
  ProviderApiSpend,
  UpstreamQuota
} from '../../../../../shared/agent-usage/rate-limits/rate-limit-types'
import { formatApiSpend } from '../../../../../shared/agent-usage/display/api-spend-format'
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

/** Value-only local spend for upstream-quota copy, e.g. "188.7M tok" or "~$4.20" without repeating "today". */
export function formatUpstreamQuotaLocalSpendValue(
  spend: ProviderApiSpend,
  t: Translate,
  locale?: string
): string {
  const display = formatApiSpend(spend, locale)
  return display.tokens
    ? `${display.amount} ${t('auto.components.status.bar.usageChipTitle.apiSpendTokens', 'tok')}`
    : display.amount
}
