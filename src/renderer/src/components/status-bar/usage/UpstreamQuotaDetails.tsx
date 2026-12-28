import type { UpstreamQuota } from '../../../../../shared/agent-usage/rate-limits/rate-limit-types'
import type { UsagePercentageDisplay } from '../../../../../shared/agent-usage/display/usage-percentage-display'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import {
  formatUpstreamQuotaRemainingLine,
  formatUpstreamQuotaScope,
  formatUpstreamQuotaUsed
} from './upstream-quota-format'
import { UsageBar, UsageValue } from './usage-meter'

export function UpstreamQuotaDetails({
  quota,
  textClass,
  mutedClass,
  emptyBarClass,
  usagePercentageDisplay
}: {
  quota: UpstreamQuota
  textClass: string
  mutedClass: string
  emptyBarClass: string
  usagePercentageDisplay: UsagePercentageDisplay
}): React.JSX.Element {
  const t = useTranslate()
  const locale = useIntlLocale()
  const capped = quota.limit !== null
  return (
    <div className="space-y-1.5" data-usage-upstream-quota>
      <div className="flex items-baseline justify-between gap-2">
        <span className="min-w-0 truncate">
          <span className={`font-semibold ${textClass}`}>
            {t('auto.components.status.bar.upstreamQuota.title', 'Upstream quota')}
          </span>
          <span className={mutedClass}>{` · ${formatUpstreamQuotaScope(quota)}`}</span>
        </span>
        {capped ? (
          <UsageValue
            usedPercent={quota.usedPercent ?? 0}
            display={usagePercentageDisplay}
            className={`shrink-0 font-semibold ${textClass}`}
          />
        ) : null}
      </div>
      {capped ? (
        <UsageBar
          usedPercent={quota.usedPercent ?? 0}
          display={usagePercentageDisplay}
          tone="health"
          className="h-[6px] w-full"
          trackClassName={emptyBarClass}
        />
      ) : null}
      <div className={`flex flex-wrap items-baseline justify-between gap-x-2 ${mutedClass}`}>
        <span data-usage-upstream-quota-remaining>
          {formatUpstreamQuotaRemainingLine(quota, t, locale)}
        </span>
        <span data-usage-upstream-quota-used>{formatUpstreamQuotaUsed(quota, t, locale)}</span>
      </div>
    </div>
  )
}
