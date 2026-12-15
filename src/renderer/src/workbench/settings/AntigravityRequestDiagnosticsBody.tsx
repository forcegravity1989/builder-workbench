import type {
  AntigravityOptimizerDiagnosticRecord,
  AntigravityOptimizerDiagnostics
} from '../../../../shared/workbench/antigravity-request-optimizer'
import { Badge } from '@/components/ui/badge'
import { getIntlLocale } from '@/i18n/i18n'
import { useTranslate } from '@/i18n/use-translate'
import {
  formatBytes,
  formatCompressionRatioPercent,
  formatCompressionSavings,
  formatDurationMs,
  formatTokenCount
} from './AntigravityRequestDiagnosticsFormat'

function formatRecordTime(epochMs: number): string {
  return new Intl.DateTimeFormat(getIntlLocale(), { timeStyle: 'medium' }).format(epochMs)
}

export function DiagnosticsSummaryBar({
  snapshot
}: {
  snapshot: AntigravityOptimizerDiagnostics
}): React.JSX.Element {
  const t = useTranslate()
  const { summary } = snapshot
  const savedPct = formatCompressionSavings(summary.totalRawBytes, summary.totalWireBytes)

  return (
    <div className="grid grid-cols-2 gap-2 border-b px-4 py-3 sm:grid-cols-5 sm:px-6">
      <MetricCard
        label={t('antigravityDiagnostics.totalRequests', 'Requests')}
        value={String(summary.totalRequests)}
      />
      <MetricCard
        label={t('antigravityDiagnostics.bytesTransferred', 'Original / Wire')}
        value={`${formatBytes(summary.totalRawBytes)} → ${formatBytes(summary.totalWireBytes)}`}
      />
      <MetricCard
        label={t('antigravityDiagnostics.compressionRatio', 'Ratio / Saved')}
        value={
          summary.compressionRatio !== null
            ? `${formatCompressionRatioPercent(summary.compressionRatio)} (${savedPct})`
            : '—'
        }
        detail={
          summary.savedBytes > 0
            ? t('antigravityDiagnostics.savedAmount', 'Saved {{size}}', {
                size: formatBytes(summary.savedBytes)
              })
            : undefined
        }
      />
      <MetricCard
        label={t('antigravityDiagnostics.cacheHits', 'Z_FULL_FLUSH hits')}
        value={String(summary.cacheHits)}
        detail={
          summary.cacheReusedBytes > 0
            ? t('antigravityDiagnostics.reusedAmount', 'Reused {{size}}', {
                size: formatBytes(summary.cacheReusedBytes)
              })
            : undefined
        }
      />
      <MetricCard
        label={t('antigravityDiagnostics.autoCompacts', 'Auto /compact')}
        value={String(summary.autoCompactCount)}
        detail={
          summary.autoCompactCount > 0
            ? t('antigravityDiagnostics.compactSucceeded', '{{count}} succeeded', {
                count: summary.autoCompactSucceededCount
              })
            : undefined
        }
      />
    </div>
  )
}

function MetricCard({
  label,
  value,
  detail
}: {
  label: string
  value: string
  detail?: string
}): React.JSX.Element {
  return (
    <div className="min-w-0 rounded-md border bg-muted/35 px-2.5 py-2">
      <div className="truncate text-[11px] text-muted-foreground">{label}</div>
      <div className="mt-0.5 truncate text-sm font-semibold tabular-nums" title={value}>
        {value}
      </div>
      {detail && (
        <div className="truncate text-[11px] tabular-nums text-muted-foreground" title={detail}>
          {detail}
        </div>
      )}
    </div>
  )
}

export function DiagnosticsRecordsTable({
  records
}: {
  records: AntigravityOptimizerDiagnosticRecord[]
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="scrollbar-sleek overflow-x-auto rounded-md border">
      <table className="w-full min-w-[680px] table-fixed text-right text-xs tabular-nums">
        <colgroup>
          <col className="w-[12%]" />
          <col className="w-[33%]" />
          <col className="w-[12%]" />
          <col className="w-[12%]" />
          <col className="w-[10%]" />
          <col className="w-[10%]" />
          <col className="w-[11%]" />
        </colgroup>
        <thead className="bg-muted text-[11px] text-muted-foreground">
          <tr>
            <th scope="col" className="px-2.5 py-2 text-left">
              {t('antigravityDiagnostics.colTime', 'Time')}
            </th>
            <th scope="col" className="px-2.5 py-2 text-left">
              {t('antigravityDiagnostics.colEndpoint', 'Endpoint / Event')}
            </th>
            <th scope="col" className="px-2.5 py-2">
              {t('antigravityDiagnostics.colRaw', 'Original')}
            </th>
            <th scope="col" className="px-2.5 py-2">
              {t('antigravityDiagnostics.colWire', 'Compressed')}
            </th>
            <th scope="col" className="px-2.5 py-2">
              {t('antigravityDiagnostics.colRatio', 'Ratio')}
            </th>
            <th scope="col" className="px-2.5 py-2">
              {t('antigravityDiagnostics.colDuration', 'Duration')}
            </th>
            <th scope="col" className="px-2.5 py-2">
              {t('antigravityDiagnostics.colStatus', 'Status')}
            </th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {records.map((record) =>
            record.kind === 'request' ? (
              <tr key={record.id}>
                <td className="px-2.5 py-2 text-left text-muted-foreground">
                  {formatRecordTime(record.time)}
                </td>
                <td className="px-2.5 py-2 text-left">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
                      {record.method}
                    </span>
                    <span className="truncate font-mono" title={record.path}>
                      {record.path}
                    </span>
                    {record.cacheHit && (
                      <Badge variant="referenceLabel" className="shrink-0">
                        Z_FULL_FLUSH
                      </Badge>
                    )}
                  </div>
                </td>
                <td className="px-2.5 py-2">{formatBytes(record.rawBytes)}</td>
                <td className="px-2.5 py-2 font-medium">{formatBytes(record.wireBytes)}</td>
                <td className="px-2.5 py-2 text-muted-foreground">
                  {record.compressed
                    ? formatCompressionSavings(record.rawBytes, record.wireBytes)
                    : t('antigravityDiagnostics.passthrough', 'Pass')}
                </td>
                <td className="px-2.5 py-2 text-muted-foreground">
                  {formatDurationMs(record.durationMs)}
                </td>
                <td
                  className={
                    record.outcome === 'ok'
                      ? 'px-2.5 py-2'
                      : 'px-2.5 py-2 font-medium text-destructive'
                  }
                >
                  {record.status ?? '—'}
                  {record.outcome === 'aborted' && (
                    <span className="ml-1">{t('antigravityDiagnostics.aborted', 'Aborted')}</span>
                  )}
                </td>
              </tr>
            ) : (
              <tr key={record.id} className="bg-muted/25">
                <td className="px-2.5 py-2 text-left text-muted-foreground">
                  {formatRecordTime(record.time)}
                </td>
                <td className="px-2.5 py-2 text-left">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <Badge variant="referenceLabel" className="shrink-0">
                      /compact
                    </Badge>
                    <span className="truncate">
                      {record.reason === 'wire-budget'
                        ? t('antigravityDiagnostics.reasonWireBudget', '1 MB wire budget')
                        : t('antigravityDiagnostics.reasonTokens', 'Token threshold')}
                    </span>
                  </div>
                </td>
                <td className="px-2.5 py-2">
                  {record.usedTokens !== null
                    ? `${formatTokenCount(record.usedTokens)} tok`
                    : record.wireBytes !== null
                      ? formatBytes(record.wireBytes)
                      : '—'}
                </td>
                <td className="px-2.5 py-2 text-muted-foreground">—</td>
                <td className="px-2.5 py-2 text-muted-foreground">—</td>
                <td className="px-2.5 py-2 text-muted-foreground">
                  {formatDurationMs(record.durationMs)}
                </td>
                <td
                  className={
                    record.outcome === 'compacted'
                      ? 'px-2.5 py-2 font-medium text-primary'
                      : 'px-2.5 py-2 font-medium text-destructive'
                  }
                >
                  {record.outcome === 'compacted'
                    ? t('antigravityDiagnostics.compacted', 'Compacted')
                    : t('antigravityDiagnostics.compactFailed', 'Failed')}
                </td>
              </tr>
            )
          )}
        </tbody>
      </table>
    </div>
  )
}
