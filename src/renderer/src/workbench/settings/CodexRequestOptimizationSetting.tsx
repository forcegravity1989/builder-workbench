import { Info } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import {
  CODEX_OPTIMIZER_MAX_BYTES,
  CODEX_OPTIMIZER_MIN_BYTES,
  type CodexRequestOptimizerPatch,
  type CodexRequestOptimizerState
} from '../../../../shared/workbench/codex-request-optimizer'
import { SettingsRow } from '@/components/settings/form-controls/SettingsFormControls'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { readIpcErrorMessage } from '@/runtime/errors/ipc-error'

const BYTES_PER_MB = 1_000_000

export function CodexRequestOptimizationSetting(): React.JSX.Element {
  const t = useTranslate()
  const [value, setValue] = useState<CodexRequestOptimizerState | null>(null)
  const [pendingEnabled, setPendingEnabled] = useState<boolean | undefined>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [revision, setRevision] = useState(0)
  const request = useRef(0)
  const writing = useRef(false)
  const masterId = useId()
  const visionId = useId()
  const childrenId = useId()
  const label = t('codexOptimizer.title', 'Request optimization')
  const unknownError = t('codexOptimizer.unavailable', 'Could not read Codex settings.')

  useEffect(() => {
    const id = ++request.current
    void window.api.codexRequestOptimizer.read().then(
      (state) => {
        if (id === request.current) {
          setError(null)
          setValue(state)
        }
      },
      (cause: unknown) => {
        if (id === request.current) {
          setValue(null)
          setError(readIpcErrorMessage(cause) ?? unknownError)
        }
      }
    )
    return () => {
      request.current++
    }
  }, [revision, unknownError])

  async function apply(patch: CodexRequestOptimizerPatch): Promise<void> {
    if (writing.current) {
      return
    }
    writing.current = true
    const id = ++request.current
    setPendingEnabled(patch.enabled)
    setBusy(true)
    setError(null)
    try {
      const state = await window.api.codexRequestOptimizer.apply(patch)
      if (id === request.current) {
        setValue(state)
      }
    } catch (cause) {
      if (id === request.current) {
        // A partially applied update must be read back before the next edit.
        setValue(null)
        setError(readIpcErrorMessage(cause) ?? unknownError)
      }
    } finally {
      writing.current = false
      setPendingEnabled(undefined)
      setBusy(false)
    }
  }

  const expanded = pendingEnabled ?? value?.enabled

  return (
    <div>
      <SettingsRow
        htmlFor={masterId}
        label={label}
        labelAccessory={
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                aria-label={t('codexOptimizer.scopeLabel', 'Which Codex sessions are affected?')}
                className="grid size-5 place-items-center rounded text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
              >
                <Info className="size-3.5" />
              </button>
            </TooltipTrigger>
            <TooltipContent className="max-w-xs">
              {t(
                'codexOptimizer.scope',
                'Compresses requests for Monica, Codex App and terminal sessions that share your default Windows Codex configuration. Restart an open Codex client to apply changes.'
              )}
            </TooltipContent>
          </Tooltip>
        }
        control={
          value ? (
            <div className="flex items-center gap-2">
              {pendingEnabled !== undefined && (
                <span role="status" className="text-xs text-muted-foreground">
                  {pendingEnabled
                    ? t('codexOptimizer.enabling', 'Enabling…')
                    : t('codexOptimizer.disabling', 'Disabling…')}
                </span>
              )}
              <Switch
                id={masterId}
                checked={expanded}
                disabled={busy}
                aria-controls={childrenId}
                onCheckedChange={(enabled) => void apply({ enabled })}
              />
            </div>
          ) : error ? (
            <div className="flex flex-wrap gap-1">
              <Button
                variant="ghost"
                size="xs"
                disabled={busy}
                onClick={() => {
                  setError(null)
                  setRevision((previous) => previous + 1)
                }}
              >
                {t('codexOptimizer.retry', 'Read again')}
              </Button>
              <Button
                variant="ghost"
                size="xs"
                disabled={busy}
                onClick={() => void apply({ enabled: false })}
              >
                {t('codexOptimizer.restore', 'Restore original configuration')}
              </Button>
            </div>
          ) : (
            <span role="status" className="text-xs text-muted-foreground">
              {busy
                ? t('codexOptimizer.restoring', 'Restoring…')
                : t('codexOptimizer.reading', 'Reading…')}
            </span>
          )
        }
      />
      {error && (
        <p role="alert" className="break-words text-xs text-destructive">
          {error}
        </p>
      )}
      <div id={childrenId} hidden={!expanded} className="ml-3 border-l border-border pl-3">
        {value && expanded && (
          <>
            <BudgetSetting
              key={value.budgetBytes}
              bytes={value.budgetBytes}
              disabled={busy}
              onSave={(budgetBytes) => void apply({ budgetBytes })}
            />
            <SettingsRow
              htmlFor={visionId}
              label={t('codexOptimizer.vision', 'Isolated image analysis')}
              control={
                <Switch
                  id={visionId}
                  checked={value.isolatedVision}
                  disabled={busy}
                  onCheckedChange={(isolatedVision) => void apply({ isolatedVision })}
                />
              }
            />
          </>
        )}
      </div>
    </div>
  )
}

function BudgetSetting({
  bytes,
  disabled,
  onSave
}: {
  bytes: number
  disabled: boolean
  onSave: (bytes: number) => void
}): React.JSX.Element {
  const t = useTranslate()
  const id = useId()
  const [draft, setDraft] = useState(String(bytes / BYTES_PER_MB))
  const budgetBytes = Math.round(Number(draft) * BYTES_PER_MB)
  const changed = bytes !== budgetBytes
  return (
    <SettingsRow
      htmlFor={id}
      label={t('codexOptimizer.budget', 'Maximum request size')}
      control={
        <form
          className="flex items-center gap-1.5"
          onSubmit={(event) => {
            event.preventDefault()
            if (changed && !disabled) {
              onSave(budgetBytes)
            }
          }}
        >
          <Input
            type="number"
            density="compact"
            id={id}
            required
            min={CODEX_OPTIMIZER_MIN_BYTES / BYTES_PER_MB}
            max={CODEX_OPTIMIZER_MAX_BYTES / BYTES_PER_MB}
            step="0.000001"
            value={draft}
            disabled={disabled}
            aria-describedby={`${id}-unit`}
            className="w-32 text-right"
            onChange={(event) => setDraft(event.target.value)}
          />
          <span id={`${id}-unit`} className="text-xs text-muted-foreground">
            MB
          </span>
          {changed && (
            <Button variant="ghost" size="xs" type="submit" disabled={disabled}>
              {t('codexOptimizer.save', 'Save')}
            </Button>
          )}
        </form>
      }
    />
  )
}
