import { useEffect, useRef, useState } from 'react'
import { groupedBy } from '../../../../shared/collections/grouped-by'
import type {
  CodexOptimizerDiagnostic,
  CodexOptimizerDiagnostics
} from '../../../../shared/workbench/codex-request-optimizer'
import { SettingsRow } from '@/components/settings/form-controls/SettingsFormControls'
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
    void refresh()
    const timer = window.setInterval(() => void refresh(), 1500)
    return () => {
      closed = true
      window.clearInterval(timer)
    }
  }, [open])

  async function toggle(): Promise<void> {
    if (!snapshot || updating.current) {
      return
    }
    revision.current++
    updating.current = true
    setSaving(true)
    try {
      setSnapshot(await window.api.codexRequestOptimizer.diagnostics(!snapshot.enabled))
      setError(false)
    } catch {
      setError(true)
    } finally {
      updating.current = false
      setSaving(false)
    }
  }

  const sessions = groupedBy(snapshot?.records ?? [], (request) => request.session ?? 'unknown')
  const sessionLabel = (key: string): string => {
    if (key === 'unknown') {
      return t('codexDiagnostics.unknown', 'Unknown session')
    }
    const thread = sessions.get(key)?.[0]?.threadId
    const shortId = thread ? `${thread.slice(-8)} / ${key.slice(0, 4)}` : key
    return `Codex · ${shortId}`
  }
  const sessionKeys = [...sessions.keys()].sort()
  const visible = sessionKeys.filter((key) => !filter || filter === key)
  const visibleCount = filter
    ? (sessions.get(filter)?.length ?? 0)
    : (snapshot?.records.length ?? 0)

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
        <DialogHeader className="px-6 pb-3 pt-5">
          <DialogTitle>{t('codexDiagnostics.title', 'Request diagnostics')}</DialogTitle>
          <DialogDescription className="sr-only">
            {t(
              'codexDiagnostics.description',
              'Codex request sizes and summary activity by session.'
            )}
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap items-center justify-between gap-2 border-y px-6 py-2">
          <label className="flex items-center gap-2 text-xs text-muted-foreground">
            {t('codexDiagnostics.session', 'Session')}
            <select
              className="rounded-md border bg-background px-2 py-1 text-foreground"
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
            >
              <option value="">{t('codexDiagnostics.all', 'All sessions')}</option>
              {filter && !sessions.has(filter) && (
                <option value={filter}>{sessionLabel(filter)}</option>
              )}
              {sessionKeys.map((key) => (
                <option value={key} key={key}>
                  {sessionLabel(key)}
                </option>
              ))}
            </select>
          </label>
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
              onClick={() => void toggle()}
            >
              {snapshot?.enabled
                ? t('codexDiagnostics.stop', 'Stop collection')
                : t('codexDiagnostics.start', 'Start collection')}
            </Button>
          </div>
        </div>
        <div className="scrollbar-sleek min-h-32 overflow-auto px-6 pb-4">
          {error && (
            <p role="alert" className="pt-3 text-sm text-destructive">
              {t('codexDiagnostics.unavailable', 'Request diagnostics unavailable. Reconnecting…')}
            </p>
          )}
          {visible.map((key) => (
            <DiagnosticSession
              key={key}
              label={sessionLabel(key)}
              records={sessions.get(key) ?? []}
            />
          ))}
          {!error && snapshot && !visible.length && (
            <p className="py-8 text-center text-sm text-muted-foreground">
              {filter
                ? t('codexDiagnostics.sessionEmpty', 'No requests for this session')
                : snapshot?.enabled
                  ? t('codexDiagnostics.waiting', 'Waiting for requests')
                  : t('codexDiagnostics.empty', 'Start collection to see requests.')}
            </p>
          )}
        </div>
        <footer className="flex justify-between gap-3 border-t px-6 py-2 text-xs text-muted-foreground">
          <span>
            {t('codexDiagnostics.requestCount', 'Request count')} {visibleCount}
          </span>
          <span>{t('codexDiagnostics.units', 'Sizes in bytes (B)')}</span>
        </footer>
      </DialogContent>
    </Dialog>
  )
}

const numberFormat = new Intl.NumberFormat()
const timeFormat = new Intl.DateTimeFormat(undefined, { timeStyle: 'medium' })

function DiagnosticSession({
  label,
  records
}: {
  label: string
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
    <section className="pt-4">
      <h4 className="mb-2 flex items-center gap-3 text-sm font-semibold">
        {label}
        <span className="border-l pl-3 text-xs font-normal text-muted-foreground">
          {t('codexDiagnostics.requestCount', 'Request count')} {records.length}
        </span>
      </h4>
      <div className="overflow-x-auto rounded-md border">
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
    </section>
  )
}

function DiagnosticRow({ record }: { record: CodexOptimizerDiagnostic }): React.JSX.Element {
  const t = useTranslate()
  const [expanded, setExpanded] = useState(false)
  const label = record.summaryFailed
    ? t('codexDiagnostics.summaryFailed', 'Summary failed')
    : record.summaryCalls
      ? t('codexDiagnostics.created', 'New summary')
      : record.reused
        ? t('codexDiagnostics.reused', 'Reused summary')
        : record.outboundBytes !== null
          ? t('codexDiagnostics.direct', 'Forwarded')
          : '—'
  const display = (value: number | null): string =>
    value === null ? '—' : numberFormat.format(value)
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
              {timeFormat.format(record.time)}
            </span>
          </button>
        </td>
        <td className="whitespace-nowrap px-3 py-2 text-left">
          <span
            className={
              record.summaryCalls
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
        <td className={record.state === 'complete' ? 'px-3 py-2' : 'px-3 py-2 text-destructive'}>
          {record.status ?? '—'}
          {record.state !== 'complete' && (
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
                {t('codexDiagnostics.tokens', 'Input tokens · upstream response usage')}{' '}
                {display(record.inputTokens)}
              </span>
            </div>
          </td>
        </tr>
      )}
    </>
  )
}
