import type { UpstreamQuota } from '../rate-limits/rate-limit-types'

/**
 * Normalize an Anthropic-compatible base URL for comparing Claude settings with built-in
 * provider endpoints. Rejects invalid URLs and URLs carrying embedded credentials.
 */
export function normalizeAnthropicBaseUrl(value: string | null | undefined): string | null {
  const trimmed = value?.trim()
  if (!trimmed || !URL.canParse(trimmed)) {
    return null
  }
  const url = new URL(trimmed)
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    return null
  }
  if (url.username || url.password) {
    return null
  }
  url.search = ''
  url.hash = ''
  url.pathname = url.pathname.replace(/\/+$/u, '').replace(/\/v1$/u, '')
  return url.toString().replace(/\/$/u, '')
}

/** Remaining daily quota in provider units; null when the provider reports no cap. */
export function getUpstreamQuotaRemaining(quota: UpstreamQuota): number | null {
  return quota.limit === null ? null : Math.max(0, quota.limit - quota.used)
}

/** Format a provider quota number without inventing a currency symbol or unit. */
export function formatUpstreamQuotaAmount(value: number, locale = 'en-US'): string {
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(value)
}
