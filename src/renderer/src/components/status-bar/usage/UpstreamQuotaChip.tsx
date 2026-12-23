import { AlertTriangle } from 'lucide-react'
import type {
  ProviderRateLimits,
  UpstreamQuota
} from '../../../../../shared/agent-usage/rate-limits/rate-limit-types'
import { formatApiSpend } from '../../../../../shared/agent-usage/display/api-spend-format'
import { getProviderDisplayName } from '../../../../../shared/agent-usage/display/usage-provider-windows'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { ProviderIcon } from './provider-usage-panel'
import { formatApiSpendText } from './usage-chip-title'
import {
  formatUpstreamQuotaCompact,
  formatUpstreamQuotaRemainingLine,
  formatUpstreamQuotaScope,
  formatUpstreamQuotaUnitNote,
  formatUpstreamQuotaUsed
} from './upstream-quota-format'

/** Provider-reported remaining quota for Claude API-key/gateway logins; local spend stays in the title. */
export function UpstreamQuotaChip({
  p,
  quota,
  className,
  compactBar,
  hostLabel,
  measuring,
  stale
}: {
  p: ProviderRateLimits
  quota: UpstreamQuota
  className: string
  compactBar: boolean
  hostLabel?: string
  measuring: boolean
  stale: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const locale = useIntlLocale()
  const label = formatUpstreamQuotaCompact(quota, t, locale)
  const titleParts = measuring
    ? []
    : [
        `${getProviderDisplayName(p.provider)} · ${t('auto.components.status.bar.upstreamQuota.title', 'Upstream quota')} (${formatUpstreamQuotaScope(quota)})`,
        formatUpstreamQuotaRemainingLine(quota, t, locale),
        formatUpstreamQuotaUsed(quota, t, locale),
        formatUpstreamQuotaUnitNote(t)
      ]
  if (!measuring && p.apiSpend) {
    titleParts.push(
      t(
        'auto.components.status.bar.upstreamQuota.localSpendToday',
        'Today on this machine: {{value}}',
        {
          value: formatApiSpendText(formatApiSpend(p.apiSpend, locale), t)
        }
      )
    )
  }
  if (!measuring && stale) {
    titleParts.push(
      t(
        'auto.components.status.bar.upstreamQuota.staleHint',
        'Showing the last read quota; refresh failed'
      )
    )
  }
  if (!measuring && hostLabel) {
    titleParts.push(hostLabel)
  }
  return (
    <span className={className} title={titleParts.length ? titleParts.join('\n') : undefined}>
      <ProviderIcon provider={p.provider} size={12} />
      {!compactBar ? (
        <span className="text-muted-foreground">
          {t('auto.components.status.bar.upstreamQuota.title', 'Upstream quota')}
        </span>
      ) : null}
      <span className="tabular-nums text-foreground">{label}</span>
      {stale ? <AlertTriangle size={11} className="text-muted-foreground/80" /> : null}
    </span>
  )
}
