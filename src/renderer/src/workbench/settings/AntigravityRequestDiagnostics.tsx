import { installWindowVisibilityInterval } from '@/lib/window-activity/window-visibility-interval'
import { RefreshCw, Trash2 } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  ANTIGRAVITY_AUTO_COMPACT_PRESET_220K,
  ANTIGRAVITY_AUTO_COMPACT_PRESET_450K,
  type AntigravityOptimizerDiagnostics
} from '../../../../shared/workbench/antigravity-request-optimizer'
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
import { DiagnosticsRecordsTable, DiagnosticsSummaryBar } from './AntigravityRequestDiagnosticsBody'
import { formatTokenCount } from './AntigravityRequestDiagnosticsFormat'

export function AntigravityRequestDiagnostics({
  disabled
}: {
  disabled: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  const [snapshot, setSnapshot] = useState<AntigravityOptimizerDiagnostics>()
  const [error, setError] = useState(false)
  const [busy, setBusy] = useState(false)
  const revision = useRef(0)
  const pending = useRef(false)

  const refresh = useCallback(async (force = false): Promise<void> => {
    if (pending.current && !force) {
      return
    }
    const requestRevision = ++revision.current
    pending.current = true
    try {
      const current = await window.api.antigravityRequestOptimizer.diagnostics()
      if (revision.current === requestRevision) {
        setSnapshot(current)
        setError(false)
      }
    } catch {
      if (revision.current === requestRevision) {
        setError(true)
      }
    } finally {
      pending.current = false
    }
  }, [])

  useEffect(() => {
    if (!open) {
      return
    }
    let closed = false
    const poll = async (force: boolean): Promise<void> => {
      if (closed) {
        return
      }
      await refresh(force)
    }
    const stopPolling = installWindowVisibilityInterval({
      run: () => void poll(false),
      runOnVisible: () => void poll(true),
      intervalMs: 1500
    })
    return () => {
      closed = true
      stopPolling()
    }
  }, [open, refresh])

  async function handleClear(): Promise<void> {
    if (busy) {
      return
    }
    const requestRevision = ++revision.current
    setBusy(true)
    try {
      const next = await window.api.antigravityRequestOptimizer.clearDiagnostics()
      if (revision.current === requestRevision) {
        setSnapshot(next)
        setError(false)
      }
    } catch {
      if (revision.current === requestRevision) {
        setError(true)
      }
    } finally {
      setBusy(false)
    }
  }

  const thresholdLabel = formatThresholdStatus(snapshot, t)
  const endpointsText =
    snapshot && snapshot.activeEndpoints.length > 0
      ? snapshot.activeEndpoints.join(', ')
      : t('antigravityDiagnostics.endpointIdle', 'Idle (starts with session)')

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (busy) {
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
        label={t('antigravityDiagnostics.title', 'Request diagnostics')}
        control={
          <DialogTrigger asChild>
            <Button variant="outline" size="xs" disabled={disabled}>
              {t('antigravityDiagnostics.view', 'View diagnostics')}
            </Button>
          </DialogTrigger>
        }
      />
      <DialogContent
        surface="panel"
        className="max-h-[85vh] grid-rows-[auto_auto_auto_minmax(0,1fr)_auto] sm:max-w-[min(924px,calc(100vw-2rem))]"
      >
        <div className="px-4 pb-3 pt-5 sm:px-6">
          <DialogHeader>
            <DialogTitle>{t('antigravityDiagnostics.title', 'Request diagnostics')}</DialogTitle>
            <DialogDescription className="sr-only">
              {t(
                'antigravityDiagnostics.description',
                'Live Antigravity gzip relay compression metrics and auto-compact activity.'
              )}
            </DialogDescription>
          </DialogHeader>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 border-y px-4 py-2 sm:px-6">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <Badge variant={snapshot?.relayEnabled ? 'default' : 'outline'}>
              {!snapshot
                ? t('antigravityDiagnostics.reading', 'Reading…')
                : snapshot.relayEnabled
                  ? t('antigravityDiagnostics.relayOn', 'Relay enabled')
                  : t('antigravityDiagnostics.relayOff', 'Relay off')}
            </Badge>
            <span className="text-muted-foreground">
              {t('antigravityDiagnostics.endpoint', 'Endpoint')}:{' '}
              <span className="font-mono text-foreground">{endpointsText}</span>
            </span>
            <span className="text-muted-foreground">
              {t('antigravityDiagnostics.threshold', 'Auto-compact')}:{' '}
              <span className="text-foreground">{thresholdLabel}</span>
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <Button variant="outline" size="xs" disabled={busy} onClick={() => void refresh(true)}>
              <RefreshCw className="mr-1 size-3" />
              {t('antigravityDiagnostics.refresh', 'Refresh')}
            </Button>
            <Button
              variant="outline"
              size="xs"
              disabled={busy || !snapshot}
              onClick={() => void handleClear()}
            >
              <Trash2 className="mr-1 size-3" />
              {t('antigravityDiagnostics.clear', 'Clear')}
            </Button>
          </div>
        </div>
        {snapshot && <DiagnosticsSummaryBar snapshot={snapshot} />}
        <div className="scrollbar-sleek min-h-40 overflow-auto px-4 py-3 sm:px-6">
          {error && (
            <p role="alert" className="pb-3 text-sm text-destructive">
              {t(
                'antigravityDiagnostics.unavailable',
                'Request diagnostics unavailable. Retrying…'
              )}
            </p>
          )}
          {snapshot && snapshot.records.length > 0 ? (
            <DiagnosticsRecordsTable records={snapshot.records} />
          ) : !error && snapshot ? (
            <p className="py-8 text-center text-sm text-muted-foreground">
              {t(
                'antigravityDiagnostics.empty',
                'No Antigravity relay requests or auto-compact events recorded yet.'
              )}
            </p>
          ) : null}
        </div>
        <footer className="flex flex-wrap justify-between gap-3 border-t px-4 py-2 text-xs text-muted-foreground sm:px-6">
          <span>
            {t('antigravityDiagnostics.recordCount', 'Records')} {snapshot?.records.length ?? 0}
          </span>
          <span>
            {t(
              'antigravityDiagnostics.privacyNotice',
              'In-memory only; request bodies, headers, and credentials are never stored.'
            )}
          </span>
        </footer>
      </DialogContent>
    </Dialog>
  )
}

function formatThresholdStatus(
  snapshot: AntigravityOptimizerDiagnostics | undefined,
  t: ReturnType<typeof useTranslate>
): string {
  if (!snapshot) {
    return '—'
  }
  if (snapshot.autoCompactTokens === 0) {
    return t('antigravityDiagnostics.thresholdOff', 'Off (1 MB wire fallback)')
  }
  const formatted = formatTokenCount(snapshot.autoCompactTokens)
  if (
    snapshot.autoCompactTokens === ANTIGRAVITY_AUTO_COMPACT_PRESET_220K ||
    snapshot.autoCompactTokens === ANTIGRAVITY_AUTO_COMPACT_PRESET_450K
  ) {
    return formatted
  }
  return t('antigravityDiagnostics.thresholdCustom', 'Custom {{value}}', { value: formatted })
}
