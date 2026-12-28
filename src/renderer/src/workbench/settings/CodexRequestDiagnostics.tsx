import { installWindowVisibilityInterval } from '@/lib/window-activity/window-visibility-interval'
import { uiDateTimeFormat, uiNumberFormat } from '@/i18n/ui-intl-formatters'
import { ChevronRight, Search } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { groupedBy } from '../../../../shared/collections/grouped-by'
import { getRuntimePathBasename } from '../../../../shared/file-access/cross-platform-path'
import type {
  CodexOptimizerDiagnostic,
  CodexOptimizerDiagnostics
} from '../../../../shared/workbench/codex-request-optimizer'
import { SessionTime } from '@/components/right-sidebar/ai-vault/session-list/ai-vault-session-time'
import { SettingsRow } from '@/components/settings/form-controls/SettingsFormControls'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger
} from '@/components/ui/dialog'
import { useTranslate } from '@/i18n/use-translate'
import { RequestTimeline } from './RequestTimeline'
import { Input } from '@/components/ui/input'

export function CodexRequestDiagnostics({ disabled }: { disabled: boolean }): React.JSX.Element {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  const [snapshot, setSnapshot] = useState<CodexOptimizerDiagnostics>()
  const [error, setError] = useState(false)
  const [saving, setSaving] = useState(false)
  const [filter, setFilter] = useState('')
  const revision = useRef(0)
  const updating = useRef(false)

  useEffect(() => {
    if (!open) {
      return
    }
    let closed = false
    let pending = false
    async function refresh(): Promise<void> {
      if (pending || updating.current) {
        return
      }
      const requestRevision = revision.current
      pending = true
      try {
        const current = await window.api.codexRequestOptimizer.diagnostics()
        if (!closed && revision.current === requestRevision) {
          setSnapshot(current)
          setError(false)
        }
      } catch {
        if (!closed && revision.current === requestRevision) {
          setError(true)
        }
      } finally {
        pending = false
      }
    }
    const stopPolling = installWindowVisibilityInterval({
      run: () => void refresh(),
      intervalMs: 1500
    })
    return () => {
      closed = true
      stopPolling()
    }
  }, [open])

  async function update(clear = false): Promise<void> {
    if (!snapshot || updating.current) {
      return
    }
    revision.current++
    updating.current = true
    setSaving(true)
    try {
      setSnapshot(
        await window.api.codexRequestOptimizer.diagnostics(clear ? 'clear' : !snapshot.enabled)
      )
      setError(false)
    } catch {
      setError(true)
    } finally {
      updating.current = false
      setSaving(false)
    }
  }

  const searchLabel = t('codexDiagnostics.search', 'Search by name or workspace')
  const query = filter.trim().toLocaleLowerCase()
  const sessions = groupedBy(
    snapshot?.records ?? [],
    (request) => request.threadId ?? request.session ?? 'unknown'
  )
  const named: React.JSX.Element[] = []
  const other: React.JSX.Element[] = []
  let visibleCount = 0
  for (const [id, records] of sessions) {
    const thread = snapshot?.threads[id]
    const label =
      thread?.title ??
      (id === 'unknown'
        ? t('codexDiagnostics.unknown', 'Unknown thread')
        : t('codexDiagnostics.thread', 'Thread {{id}}', { id: id.slice(-8) }))
    const workspace = thread?.workspace
    if (!query || [label, workspace].some((value) => value?.toLocaleLowerCase().includes(query))) {
      visibleCount += records.length
      const session = (
        <DiagnosticSession key={id} label={label} workspace={workspace} records={records} />
      )
      if (thread?.title) {
        named.push(session)
      } else {
        other.push(session)
      }
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (saving) {
          return
        }
        if (next) {
          setSnapshot(undefined)
          setError(false)
        }
        setOpen(next)
      }}
    >
      <SettingsRow
        label={t('codexDiagnostics.title', 'Request diagnostics')}
        control={
          <DialogTrigger asChild>
            <Button variant="outline" size="xs" disabled={disabled}>
              {t('codexDiagnostics.view', 'View diagnostics')}
            </Button>
          </DialogTrigger>
        }
      />
      <DialogContent
        surface="panel"
        className="max-h-[85vh] grid-rows-[auto_auto_minmax(0,1fr)_auto] sm:max-w-[min(924px,calc(100vw-2rem))]"
      >
        <DialogHeader className="px-4 pb-3 pt-5 sm:px-6">
          <DialogTitle>{t('codexDiagnostics.title', 'Request diagnostics')}</DialogTitle>
          <DialogDescription className="sr-only">
            {t(
              'codexDiagnostics.description',
              'Codex request sizes and summary activity by session.'
            )}
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap items-center justify-between gap-2 border-y px-4 py-2 sm:px-6">
          <div className="relative min-w-0 basis-64">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              type="search"
              aria-label={searchLabel}
              placeholder={searchLabel}
              density="compact"
              inset="leadingIcon"
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
            />
          </div>
          <div className="flex items-center gap-2">
            <span role="status" className="text-xs text-muted-foreground">
              {error
                ? t('codexDiagnostics.statusUnknown', 'Status unknown')
                : !snapshot
                  ? t('codexDiagnostics.reading', 'Reading…')
                  : snapshot.enabled
                    ? t('codexDiagnostics.active', 'Collecting')
                    : t('codexDiagnostics.inactive', 'Collection off')}
            </span>
            <Button
              variant="outline"
              size="xs"
              disabled={!snapshot || saving || error}
              onClick={() => void update()}
            >
              {snapshot?.enabled
                ? t('codexDiagnostics.stop', 'Stop collection')
                : t('codexDiagnostics.start', 'Start collection')}
            </Button>
          </div>
          {snapshot && !error && snapshot.total !== undefined && (
            <div className="flex w-full flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <span>
                {t(
                  'codexDiagnostics.retention',
                  'Metadata stays on this device for up to 7 days. Collection resumes after restart until stopped.'
                )}
              </span>
              {snapshot.started != null && (
                <span>
                  {t('codexDiagnostics.started', 'Started')}{' '}
                  {uiDateTimeFormat(DATE_TIME_OPTIONS).format(new Date(snapshot.started))}
                </span>
              )}
              <span>
                {t('codexDiagnostics.total', 'Collected since clearing')} {snapshot.total}
              </span>
              {snapshot.latest != null && (
                <span>
                  {t('codexDiagnostics.latest', 'Last collected')}{' '}
                  {uiDateTimeFormat(DATE_TIME_OPTIONS).format(new Date(snapshot.latest))}
                </span>
              )}
              <Button
                variant="outline"
                size="xs"
                disabled={saving || (!snapshot.total && snapshot.saved !== false)}
                onClick={() => void update(true)}
              >
                {t('codexDiagnostics.clear', 'Clear all records')}
              </Button>
              {snapshot.saved === false && (
                <span role="alert" className="text-destructive">
                  {t(
                    'codexDiagnostics.unsaved',
                    'Local storage failed. Previous settings and records may return after restart.'
                  )}
                </span>
              )}
            </div>
          )}
        </div>
        <div className="scrollbar-sleek min-h-32 overflow-auto px-4 pb-4 sm:px-6">
          {error && (
            <p role="alert" className="pt-3 text-sm text-destructive">
              {t('codexDiagnostics.unavailable', 'Request diagnostics unavailable. Reconnecting…')}
            </p>
          )}
          {named}
          {other.length > 0 && (
            <details className="group mt-4 border-t pt-2">
              <summary className="flex cursor-pointer list-none items-center gap-1.5 rounded px-1 py-2 text-sm font-medium text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
                <ChevronRight aria-hidden="true" className="size-4 group-open:rotate-90" />
                {t('codexDiagnostics.other', 'Other threads ({{count}})', { count: other.length })}
              </summary>
              {other}
            </details>
          )}
          {!error && snapshot && named.length === 0 && other.length === 0 && (
            <p className="py-8 text-center text-sm text-muted-foreground">
              {query && sessions.size > 0
                ? t('codexDiagnostics.noMatches', 'No threads match your search.')
                : snapshot.enabled
                  ? t('codexDiagnostics.waiting', 'Waiting for requests')
                  : t('codexDiagnostics.empty', 'Start collection to see requests.')}
            </p>
          )}
        </div>
        <footer className="flex justify-between gap-3 border-t px-4 py-2 sm:px-6 text-xs text-muted-foreground">
          <span>
            {t('codexDiagnostics.requestCount', 'Request count')} {visibleCount}
          </span>
          <span>{t('codexDiagnostics.units', 'Sizes in bytes (B)')}</span>
        </footer>
      </DialogContent>
    </Dialog>
  )
}

const NUMBER_OPTIONS: Intl.NumberFormatOptions = {}
const DATE_TIME_OPTIONS: Intl.DateTimeFormatOptions = { dateStyle: 'short', timeStyle: 'medium' }
const TIME_OPTIONS: Intl.DateTimeFormatOptions = { timeStyle: 'medium' }

function DiagnosticSession({
  label,
  workspace,
  records
}: {
  label: string
  workspace?: string | null
  records: CodexOptimizerDiagnostic[]
}): React.JSX.Element {
  const t = useTranslate()
  const columns = [
    t('codexDiagnostics.request', 'Request'),
    t('codexDiagnostics.summary', 'Summary'),
    t('codexDiagnostics.raw', 'Original'),
    t('codexDiagnostics.encoded', 'After Zstd'),
    t('codexDiagnostics.outbound', 'Sent'),
    'HTTP'
  ]
  return (
    <details className="group/session border-b last:border-b-0">
      <summary className="flex cursor-pointer list-none items-center gap-2 rounded px-2 py-2.5 hover:bg-muted focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
        <ChevronRight
          aria-hidden="true"
          className="size-4 shrink-0 text-muted-foreground group-open/session:rotate-90"
        />
        <span className="min-w-0 flex-1">
          <span
            className="block max-w-[22rem] truncate text-[13px] font-medium leading-5"
            title={label}
          >
            {label}
          </span>
          <span className="mt-0.5 flex min-w-0 items-center gap-1.5">
            <SessionTime value={new Date(records[0].time).toISOString()} />
            {workspace && (
              <Badge
                variant="outline"
                className="h-5 min-w-0 max-w-56 shrink rounded-sm px-1.5 py-0 text-[11px] text-muted-foreground"
                title={workspace}
              >
                <span className="truncate">{getRuntimePathBasename(workspace) || workspace}</span>
              </Badge>
            )}
          </span>
        </span>
        <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
          {t('codexDiagnostics.requestCount', 'Request count')} {records.length}
        </span>
      </summary>
      <div
        role="region"
        aria-label={label}
        tabIndex={0}
        className="scrollbar-sleek mb-3 overflow-x-auto rounded-md border focus-visible:outline-ring"
      >
        <table
          className="w-full min-w-[640px] table-fixed text-right text-sm tabular-nums"
          aria-label={label}
        >
          <colgroup>
            <col className="w-[23%]" />
            <col className="w-[18%]" />
            <col className="w-[15%]" />
            <col className="w-[15%]" />
            <col className="w-[15%]" />
            <col className="w-[14%]" />
          </colgroup>
          <thead className="bg-muted text-xs text-muted-foreground">
            <tr>
              {columns.map((column, index) => (
                <th
                  key={column}
                  scope="col"
                  className={index < 2 ? 'px-3 py-2 text-left' : 'px-3 py-2'}
                >
                  {column}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y">
            {records.map((record) => (
              <DiagnosticRow key={record.id} record={record} />
            ))}
          </tbody>
        </table>
      </div>
    </details>
  )
}

function DiagnosticRow({ record }: { record: CodexOptimizerDiagnostic }): React.JSX.Element {
  const t = useTranslate()
  const [expanded, setExpanded] = useState(false)
  const created = record.trace?.validCount ?? record.summaryCalls
  const label =
    record.summaryFailed || (!record.trace && record.stopReason)
      ? t('codexDiagnostics.summaryFailed', 'Summary failed')
      : created
        ? t('codexDiagnostics.created', 'New summary')
        : record.reused
          ? t('codexDiagnostics.reused', 'Reused summary')
          : record.outboundBytes !== null
            ? t('codexDiagnostics.direct', 'Forwarded')
            : '—'
  const display = (value: number | null): string =>
    value === null ? '—' : uiNumberFormat(NUMBER_OPTIONS).format(value)
  return (
    <>
      <tr>
        <td className="px-3 py-2 text-left">
          <button
            type="button"
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
            className="rounded text-left hover:underline"
          >
            <span aria-hidden="true">{expanded ? '▾ ' : '▸ '}</span>
            {record.turn
              ? `${t('codexDiagnostics.turn', 'Turn')} ${record.turn.slice(-8)}`
              : `#${record.id}`}
            <span className="block text-xs text-muted-foreground">
              {uiDateTimeFormat(TIME_OPTIONS).format(record.time)}
            </span>
          </button>
        </td>
        <td className="whitespace-nowrap px-3 py-2 text-left">
          <span
            className={
              created
                ? 'rounded bg-primary/10 px-1.5 py-0.5 font-semibold text-primary'
                : record.reused
                  ? 'rounded border bg-muted px-1.5 py-0.5'
                  : 'text-muted-foreground'
            }
          >
            {label}
          </span>
        </td>
        <td className="px-3 py-2">{display(record.rawBytes)}</td>
        <td className="px-3 py-2">{display(record.zstdBytes)}</td>
        <td className="px-3 py-2 font-semibold">
          {display(record.outboundBytes)}
          {record.localNextHop && (
            <span title={t('codexDiagnostics.nextHop', 'Sent to the next local relay')}> *</span>
          )}
        </td>
        <td
          className={
            (record.trace ? record.trace.reason === 'complete' : record.state === 'complete')
              ? 'px-3 py-2'
              : 'px-3 py-2 text-destructive'
          }
        >
          {record.status ?? '—'}
          {record.trace && record.trace.reason !== 'complete' && (
            <span className="ml-1">
              {record.trace.reason === 'cancelled'
                ? t('codexDiagnostics.timeline.cancelled', 'Stopped')
                : t('codexDiagnostics.failed', 'Interrupted')}
            </span>
          )}
          {!record.trace && record.state !== 'complete' && (
            <span className="ml-1">{t('codexDiagnostics.failed', 'Interrupted')}</span>
          )}
        </td>
      </tr>
      {expanded && (
        <tr className="bg-muted text-left text-xs text-muted-foreground">
          <td colSpan={6} className="px-3 py-2">
            <div className="flex flex-wrap gap-x-5 gap-y-1">
              <span>
                {record.kind === 'compact'
                  ? t('codexDiagnostics.compact', 'Native compact')
                  : record.kind === 'image'
                    ? t('codexDiagnostics.image', 'Image analysis')
                    : t('codexDiagnostics.generation', 'Generation')}
              </span>
              <span>
                {t('codexDiagnostics.items', 'Input items')} {display(record.inputItems)}
              </span>
              <span>
                {t('codexDiagnostics.covered', 'Items covered by summary')}{' '}
                {display(record.coveredItems)}
              </span>
              <span>
                {t('codexDiagnostics.calls', 'Summary calls')}{' '}
                {display(
                  !record.trace &&
                    record.lastWireBytes == null &&
                    record.state !== 'complete' &&
                    record.summaryCalls === 0
                    ? null
                    : record.summaryCalls
                )}
              </span>
              <span>
                {t('codexDiagnostics.lastWire', 'Last local request size (bytes)')}{' '}
                {display(record.lastWireBytes ?? null)}
              </span>
              {record.reused && (record.summaryCalls || record.stopReason) ? (
                <span>{t('codexDiagnostics.reused', 'Reused summary')}</span>
              ) : null}
              {record.stopReason && (
                <span>
                  {t('codexDiagnostics.reason', 'Stopped because')} ·{' '}
                  {t(`codexDiagnostics.${record.stopReason}`, record.stopReason)}
                </span>
              )}
              <span>
                {t('codexDiagnostics.tokens', 'Input tokens · upstream response usage')}{' '}
                {display(record.inputTokens)}
              </span>
            </div>
            {record.trace && <RequestTimeline trace={record.trace} />}
          </td>
        </tr>
      )}
    </>
  )
}
