import { useBlueZoneConfirmation } from '@/workbench/use-blue-zone-confirmation'
import { installWindowVisibilityInterval } from '@/lib/window-activity/window-visibility-interval'
import { useEffect, useId, useRef, useState } from 'react'
import type {
  CodexOptimizerSharingRequest,
  CodexOptimizerSharingState
} from '../../../../shared/workbench/codex-request-optimizer'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useTranslate } from '@/i18n/use-translate'
import { readIpcErrorMessage } from '@/runtime/errors/ipc-error'

type Kind = 'quota' | 'exit'
type Row = CodexOptimizerSharingState['credentials'][number]
const api = () => window.api.codexRequestOptimizer

export function CodexRequestSharing({ disabled }: { disabled: boolean }): React.JSX.Element {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  const [state, setState] = useState<CodexOptimizerSharingState>()
  const [error, setError] = useState<string>()
  const [readFailed, setReadFailed] = useState(false)
  const [busy, setBusy] = useState(false)
  const reading = useRef(false)
  const confirmRisk = useBlueZoneConfirmation()
  const writing = useRef(false)
  const revision = useRef(0)
  const unavailable = t('codexSharing.unavailable', 'Could not read LAN sharing.')
  const panelId = useId()

  useEffect(() => {
    if (!open || disabled) {
      return
    }
    let mounted = true
    async function refresh(): Promise<void> {
      if (reading.current || writing.current) {
        return
      }
      reading.current = true
      const version = ++revision.current
      try {
        const result = await api().sharing({ action: 'read' })
        if (mounted && version === revision.current) {
          setState(result)
          setReadFailed(false)
        }
      } catch {
        if (mounted && version === revision.current) {
          setState(undefined)
          setReadFailed(true)
        }
      } finally {
        reading.current = false
      }
    }
    const stopPolling = installWindowVisibilityInterval({
      run: () => void refresh(),
      intervalMs: 6000
    })
    return () => {
      mounted = false
      stopPolling()
    }
  }, [open, disabled])

  async function run(request: CodexOptimizerSharingRequest): Promise<'done' | 'copied' | false> {
    if (writing.current || disabled) {
      return false
    }
    if (
      ['issue', 'use', 'copy'].includes(request.action) &&
      confirmRisk &&
      !(await confirmRisk())
    ) {
      return false
    }
    writing.current = true
    revision.current++
    setBusy(true)
    setError(undefined)
    try {
      const { link, ...result } = await api().sharing(request)
      setState({ ...result, link: null })
      setReadFailed(false)
      if (!link) {
        return 'done'
      }
      try {
        await window.api.ui.writeSecretClipboardText(link)
        return 'copied'
      } catch {
        setError(t('codexSharing.copyFailed', 'Could not copy the link. Try Copy link again.'))
        return 'done'
      }
    } catch (cause) {
      setError(readIpcErrorMessage(cause) ?? t('codexSharing.failed', 'Sharing action failed.'))
      return false
    } finally {
      writing.current = false
      setBusy(false)
    }
  }

  return (
    <div className="border-t border-border py-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-medium">{t('codexSharing.title', 'LAN sharing')}</span>
        <Button
          size="xs"
          variant="ghost"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={async () => {
            if (open || !confirmRisk || (await confirmRisk())) {
              setOpen(!open)
            }
          }}
        >
          {open ? t('codexSharing.hide', 'Hide') : t('codexSharing.manage', 'Manage sharing')}
        </Button>
      </div>
      <div id={panelId} hidden={!open}>
        {open && (
          <>
            <p className="mt-2 text-xs text-muted-foreground">
              {t(
                'codexSharing.scope',
                'For your own devices. Keep links private. After changing quota, restart open Codex clients that use the default Windows configuration.'
              )}
            </p>
            {(error || readFailed) && (
              <p role="alert" className="mt-2 break-words text-xs text-destructive">
                {error || unavailable}
              </p>
            )}
            {state
              ? (['quota', 'exit'] as const).map((kind) => (
                  <SharingSource
                    key={kind}
                    kind={kind}
                    active={state.active[kind]}
                    rows={state.credentials.filter((row) => row.kind === kind)}
                    disabled={disabled || busy}
                    run={run}
                  />
                ))
              : !error &&
                !readFailed && (
                  <p role="status" className="mt-2 text-xs">
                    {t('codexSharing.reading', 'Reading sharing status…')}
                  </p>
                )}
          </>
        )}
      </div>
    </div>
  )
}

function SharingSource({
  kind,
  active,
  rows,
  disabled,
  run
}: {
  kind: Kind
  active: string | null
  rows: Row[]
  disabled: boolean
  run: (request: CodexOptimizerSharingRequest) => Promise<'done' | 'copied' | false>
}): React.JSX.Element {
  const t = useTranslate()
  const [mode, setMode] = useState<'issue' | 'use'>()
  const [notice, setNotice] = useState(false)
  const title =
    kind === 'quota' ? t('codexSharing.quota', 'Quota') : t('codexSharing.exit', 'Network exit')
  const source = rows.find((row) => row.id === active)
  const local = t('codexSharing.local', 'This device')
  const unknown = t('codexSharing.unknown', 'Unconfirmed')

  return (
    <section
      aria-label={title}
      className="mt-3 space-y-2 rounded-md border border-border p-3 text-sm"
    >
      <div className="flex flex-wrap items-center gap-2">
        <p className="mr-auto break-all">
          <strong>{title}</strong> · {active ? (source?.label ?? unknown) : local}
        </p>
        {active && (
          <Button
            size="xs"
            variant="ghost"
            disabled={disabled}
            onClick={() => void run({ action: 'local', kind })}
          >
            {t('codexSharing.restoreLocal', 'Use this device')}
          </Button>
        )}
        <Button
          size="xs"
          variant="outline"
          disabled={disabled}
          onClick={() => {
            setNotice(false)
            setMode(mode === 'issue' ? undefined : 'issue')
          }}
        >
          {t('codexSharing.issue', 'Create link')}
        </Button>
        <Button
          size="xs"
          variant="outline"
          disabled={disabled}
          onClick={() => {
            setNotice(false)
            setMode(mode === 'use' ? undefined : 'use')
          }}
        >
          {t('codexSharing.import', 'Use a link')}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        {kind === 'quota'
          ? t(
              'codexSharing.quotaTip',
              'Borrowing quota leaves your network exit selection as is. If you use a proxy, use the same proxy on both devices for a consistent network exit.'
            )
          : t(
              'codexSharing.exitTip',
              'Codex requests use the selected device’s network. “This device” means your current computer. When borrowing only the exit, requests to loopback addresses such as localhost still go to the custom Codex service on this computer.'
            )}
      </p>
      {mode && (
        <SharingForm
          key={mode}
          kind={kind}
          mode={mode}
          disabled={disabled}
          submit={async (request) => {
            const result = await run(request)
            if (result) {
              setNotice(result === 'copied')
              setMode(undefined)
            }
          }}
        />
      )}
      {notice && (
        <p role="status" className="text-xs text-muted-foreground">
          {t('codexSharing.copied', 'Link copied.')}
        </p>
      )}
      {rows.map((row) => (
        <div key={row.id} className="flex flex-wrap items-center gap-2 border-t border-border pt-2">
          <div className="mr-auto min-w-0">
            <p className="break-all">
              {row.label} ·{' '}
              {row.direction === 'in'
                ? t('codexSharing.incoming', 'Borrowed')
                : t('codexSharing.outgoing', 'Provided')}
            </p>
            <p className="text-xs text-muted-foreground">
              {row.available === null
                ? unknown
                : row.available
                  ? t('codexSharing.available', 'Available')
                  : t('codexSharing.offline', 'Unavailable')}
              {row.budget !== null && (
                <>
                  {' '}
                  · {t('codexSharing.estimatedUsage', 'Estimated use')} $
                  {row.used?.toFixed(4) ?? '—'} / ${row.budget} USD
                </>
              )}
              {row.requests !== null && (
                <>
                  {' '}
                  · {row.requests} {t('codexSharing.requests', 'requests')}
                </>
              )}
            </p>
          </div>
          {row.direction === 'out' ? (
            <Button
              size="xs"
              variant="ghost"
              disabled={disabled}
              onClick={async () => {
                setNotice(false)
                setNotice((await run({ action: 'copy', id: row.id })) === 'copied')
              }}
            >
              {t('codexSharing.copy', 'Copy link')}
            </Button>
          ) : (
            row.id !== active && (
              <Button
                size="xs"
                variant="ghost"
                disabled={disabled}
                onClick={() => void run({ action: 'use', kind, id: row.id })}
              >
                {t('codexSharing.activate', 'Activate')}
              </Button>
            )
          )}
          <Button
            size="xs"
            variant="ghost"
            disabled={disabled}
            onClick={() => void run({ action: 'forget', id: row.id })}
          >
            {row.direction === 'out'
              ? t('codexSharing.revoke', 'Revoke')
              : t('codexSharing.remove', 'Remove')}
          </Button>
        </div>
      ))}
    </section>
  )
}

function SharingForm({
  kind,
  mode,
  disabled,
  submit
}: {
  kind: Kind
  mode: 'issue' | 'use'
  disabled: boolean
  submit: (request: CodexOptimizerSharingRequest) => Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  const issuingQuota = mode === 'issue' && kind === 'quota'
  return (
    <form
      className="flex flex-wrap items-end gap-2"
      onSubmit={(event) => {
        event.preventDefault()
        const data = new FormData(event.currentTarget)
        const label = String(data.get('label')).trim()
        if (!label) {
          return
        }
        if (mode === 'use') {
          void submit({ action: mode, kind, label, link: String(data.get('link')).trim() })
        } else if (kind === 'quota') {
          void submit({ action: mode, kind, label, budget: Number(data.get('budget')) })
        } else {
          void submit({ action: mode, kind, label })
        }
      }}
    >
      <label className="grid min-w-28 flex-1 gap-1 text-xs">
        {t('codexSharing.device', 'Device name')}
        <Input name="label" density="compact" maxLength={80} required disabled={disabled} />
      </label>
      {mode === 'use' && (
        <label className="grid min-w-36 flex-1 gap-1 text-xs">
          {t('codexSharing.link', 'Sharing link')}
          <Input
            name="link"
            type="password"
            autoComplete="off"
            density="compact"
            maxLength={2048}
            required
            disabled={disabled}
          />
        </label>
      )}
      {issuingQuota && (
        <label className="grid w-32 gap-1 text-xs">
          {t('codexSharing.limit', 'Quota limit (USD)')}
          <Input
            name="budget"
            type="number"
            density="compact"
            min={1}
            max={1000000}
            step="0.01"
            defaultValue={1}
            required
            disabled={disabled}
          />
        </label>
      )}
      <Button size="xs" type="submit" disabled={disabled}>
        {mode === 'issue'
          ? t('codexSharing.createCopy', 'Create and copy')
          : t('codexSharing.activate', 'Activate')}
      </Button>
    </form>
  )
}
