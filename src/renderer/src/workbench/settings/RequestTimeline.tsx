import type { CodexOptimizerDiagnostic } from '../../../../shared/workbench/codex-request-optimizer'
import { useTranslate } from '@/i18n/use-translate'

type Trace = NonNullable<CodexOptimizerDiagnostic['trace']>

export function RequestTimeline({ trace }: { trace: Trace }) {
  const t = useTranslate()
  const labels = {
    cancelled: t('codexDiagnostics.timeline.cancelled', 'Stopped'),
    proxy: t('codexDiagnostics.timeline.proxy', 'Proxy connection failed'),
    upstream: t('codexDiagnostics.timeline.upstream', 'Upstream error'),
    complete: t('codexDiagnostics.timeline.complete', 'Completed'),
    network: t('codexDiagnostics.timeline.network', 'Connection interrupted'),
    local: t('codexDiagnostics.timeline.local', 'Preparation failed'),
    summary: t('codexDiagnostics.timeline.summary', 'Summary'),
    summaryFailed: t('codexDiagnostics.summaryFailed', 'Summary failed'),
    main: t('codexDiagnostics.timeline.main', 'Main request'),
    timeout: t('codexDiagnostics.timeline.timeout', 'Upstream timed out'),
    prepared: t('codexDiagnostics.timeline.prepared', 'Prepared only'),
    sending: t('codexDiagnostics.timeline.sending', 'Sending started'),
    sent: t('codexDiagnostics.timeline.sent', 'Body sent'),
    response: t('codexDiagnostics.timeline.response', 'Response received'),
    unknown: t('codexDiagnostics.timeline.unknown', 'Delivery unknown'),
    not_needed: t('codexDiagnostics.timeline.not_needed', 'No summary needed'),
    not_found: t('codexDiagnostics.timeline.not_found', 'No saved summary found'),
    legacy_mismatch: t(
      'codexDiagnostics.timeline.legacy_mismatch',
      'Previous summary could not be verified after the upgrade'
    ),
    scope_mismatch: t('codexDiagnostics.timeline.scope_mismatch', 'Scope differs'),
    out_of_range: t('codexDiagnostics.timeline.out_of_range', 'Coverage out of range'),
    prefix_mismatch: t('codexDiagnostics.timeline.prefix_mismatch', 'History prefix differs'),
    invalid_cut: t('codexDiagnostics.timeline.invalid_cut', 'Unsafe cut'),
    hit: t('codexDiagnostics.timeline.hit', 'Saved summary matched'),
    expired: t('codexDiagnostics.timeline.expired', 'Expired'),
    invalid: t('codexDiagnostics.timeline.invalid', 'Invalid saved summary'),
    unavailable: t('codexDiagnostics.timeline.unavailable', 'Storage unavailable'),
    exact: t('codexDiagnostics.timeline.exact', 'Exact match'),
    normalized: t('codexDiagnostics.timeline.normalized', 'Catalog changed'),
    fallback: t('codexDiagnostics.timeline.fallback', 'Earlier summary reused'),
    legacy: t('codexDiagnostics.timeline.legacy', 'Previous format verified'),
    rebuild: t('codexDiagnostics.timeline.rebuild', 'Rebuilding'),
    preserved: t('codexDiagnostics.timeline.preserved', 'Storage unchanged'),
    saved: t('codexDiagnostics.timeline.saved', 'Saved'),
    skipped: t('codexDiagnostics.timeline.saveSkipped', 'Save skipped'),
    invalid_native: t('codexDiagnostics.timeline.invalid_native', 'Invalid native checkpoint')
  }
  const progress = (row: Pick<Trace, 'candidateBytes' | 'coverage' | 'bestBytes'>) =>
    row.candidateBytes != null && (
      <span>
        {t(
          'codexDiagnostics.timeline.progress',
          'Covered {{items}} items · Candidate {{size}} B · Best {{best}} B',
          { items: row.coverage ?? '—', size: row.candidateBytes, best: row.bestBytes ?? '—' }
        )}
      </span>
    )
  return (
    <div className="mt-2 space-y-1 border-t pt-2">
      <div className="flex flex-wrap gap-x-3 font-medium">
        <span>
          {trace.attemptId} ·{' '}
          {trace.reason === 'summary' ? labels.summaryFailed : labels[trace.reason]}
        </span>
        <span>
          {t(
            'codexDiagnostics.timeline.overview',
            'Inbound {{size}} B · Limit {{budget}} B · {{valid}} valid summaries · {{total}} ms total (includes queue and proxy waits)',
            {
              size: trace.inboundBytes,
              budget: trace.budget,
              valid: trace.validCount,
              total: trace.durationMs
            }
          )}
        </span>
        {trace.lockMs != null && (
          <span>
            {t('codexDiagnostics.timeline.queue', 'Queued {{ms}} ms', { ms: trace.lockMs })}
          </span>
        )}
        {trace.cache && <span>{labels[trace.cache]}</span>}
        {trace.match && <span>{labels[trace.match]}</span>}
        {trace.cacheAction && <span>{labels[trace.cacheAction]}</span>}
        {trace.inputItems != null && (
          <span>
            {t(
              'codexDiagnostics.timeline.restore',
              '{{input}} input · {{stored}} saved · {{reused}} reused · {{added}} newly covered · {{nodes}} checkpoints · {{ms}} ms to verify',
              {
                input: trace.inputItems,
                stored: trace.storedItems,
                reused: trace.reusedItems,
                added: trace.addedItems,
                nodes: trace.checkpoints,
                ms: trace.cacheMs
              }
            )}
          </span>
        )}
        {progress(trace)}
      </div>
      {trace.omitted && (
        <div>
          {t('codexDiagnostics.timeline.skipped', 'Earlier steps omitted: {{count}}', {
            count: trace.omitted
          })}
        </div>
      )}
      <ol className="scrollbar-sleek max-h-64 overflow-y-auto">
        {trace.steps.map((step, index) => (
          <li key={index} className="flex flex-wrap gap-x-3 py-1">
            <span>
              {(trace.omitted ?? 0) + index + 1}. {labels[step.kind]} · {labels[step.stage]}{' '}
              {step.status}
            </span>
            <span>
              {t(
                'codexDiagnostics.timeline.transfer',
                '{{size}} B · {{ms}} ms including {{count}} CONNECT 407 responses and {{wait}} ms backoff',
                {
                  size: step.bytes,
                  ms: step.durationMs,
                  count: step.proxyCount,
                  wait: step.backoffMs
                }
              )}
            </span>
            {step.connectStatus != null && <span>CONNECT {step.connectStatus}</span>}
            {step.firstBodyMs != null && (
              <span>
                {t('codexDiagnostics.timeline.first', 'First body read at {{ms}} ms', {
                  ms: step.firstBodyMs
                })}
              </span>
            )}
            {progress(step)}
          </li>
        ))}
      </ol>
    </div>
  )
}
