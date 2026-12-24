import { useBlueZoneConfirmation } from '@/workbench/use-blue-zone-confirmation'
import { ChevronDown, ChevronUp, Info } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import {
  CODEX_OPTIMIZER_MAX_BYTES,
  CODEX_OPTIMIZER_MIN_BYTES,
  type CodexRequestOptimizerPatch,
  type CodexRequestOptimizerState
} from '../../../../shared/workbench/codex-request-optimizer'
import {
  SettingsRow,
  SettingsSegmentedControl
} from '@/components/settings/form-controls/SettingsFormControls'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { readIpcErrorMessage } from '@/runtime/errors/ipc-error'
import { CodexRequestDiagnostics } from './CodexRequestDiagnostics'

import { CodexRequestSharing } from './CodexRequestSharing'

const BYTES_PER_MB = 1_000_000

export function CodexRequestOptimizationSetting(): React.JSX.Element {
  const t = useTranslate()
  const [value, setValue] = useState<CodexRequestOptimizerState | null>(null)
  const [pendingEnabled, setPendingEnabled] = useState<boolean | undefined>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [revision, setRevision] = useState(0)
  const request = useRef(0)
  const confirmRisk = useBlueZoneConfirmation()
  const writing = useRef(false)
  const masterId = useId()
  const visionId = useId()
  const childrenId = useId()
  const label = t('codexOptimizer.title', 'Request optimization')
  const unknownError = t('codexOptimizer.unavailable', 'Could not read Codex settings.')

  useEffect(() => {
    const id = ++request.current
    let active = true
    void window.api.codexRequestOptimizer.read().then(
      (state) => {
        if (active && id === request.current) {
          setError(null)
          setValue(state)
        }
      },
      (cause: unknown) => {
        if (active && id === request.current) {
          setValue(null)
          setError(readIpcErrorMessage(cause) ?? unknownError)
        }
      }
    )
    return () => {
      active = false
    }
  }, [revision, unknownError])

  async function apply(patch: CodexRequestOptimizerPatch): Promise<void> {
    if (writing.current) {
      return
    }
    if ((patch.enabled || patch.isolatedVision) && confirmRisk && !(await confirmRisk())) {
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
            <CodexRequestDiagnostics disabled={busy} />
            <CodexRequestSharing disabled={busy} />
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
  const label = t('codexOptimizer.budget', 'Maximum request size')
  const [customForBytes, setCustomForBytes] = useState<number | null>(null)
  const preset = bytes === 100_000 || bytes === BYTES_PER_MB ? bytes : 'custom'
  if (customForBytes !== null && customForBytes !== bytes) {
    setCustomForBytes(null)
  }
  const choice = customForBytes === bytes ? 'custom' : preset

  return (
    <SettingsRow
      label={label}
      control={
        <div className="flex flex-col items-end gap-2">
          <SettingsSegmentedControl<number | 'custom'>
            ariaLabel={label}
            size="sm"
            value={choice}
            options={[
              { value: 100_000, label: '0.1 MB', disabled },
              { value: BYTES_PER_MB, label: '1 MB', disabled },
              { value: 'custom', label: t('codexOptimizer.custom', 'Custom'), disabled }
            ]}
            onChange={(next) => {
              if (next === 'custom') {
                setCustomForBytes(bytes)
              } else if (next === bytes) {
                setCustomForBytes(null)
              } else {
                onSave(next)
              }
            }}
          />
          {choice === 'custom' && (
            <CustomBudgetInput key={bytes} bytes={bytes} disabled={disabled} onSave={onSave} />
          )}
        </div>
      }
    />
  )
}

function CustomBudgetInput({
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
  const inputRef = useRef<HTMLInputElement>(null)
  const [draft, setDraft] = useState(String(bytes / BYTES_PER_MB))
  const budgetBytes = Math.round(Number(draft) * BYTES_PER_MB)
  const changed = bytes !== budgetBytes

  function adjust(direction: number): void {
    const start = draft && Number.isFinite(budgetBytes) ? budgetBytes : bytes
    const next = Math.min(
      CODEX_OPTIMIZER_MAX_BYTES,
      Math.max(CODEX_OPTIMIZER_MIN_BYTES, start + direction * (BYTES_PER_MB / 10))
    )
    setDraft(String(next / BYTES_PER_MB))
    inputRef.current?.focus()
  }

  function onAdjustmentKey(event: React.KeyboardEvent<HTMLElement>): void {
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault()
      adjust(event.key === 'ArrowUp' ? 1 : -1)
    }
  }

  return (
    <form
      className="flex items-center gap-1.5"
      onSubmit={(event) => {
        event.preventDefault()
        if (changed && !disabled) {
          onSave(budgetBytes)
        }
      }}
    >
      <div className="relative">
        <Input
          ref={inputRef}
          type="number"
          density="compact"
          id={id}
          required
          min={CODEX_OPTIMIZER_MIN_BYTES / BYTES_PER_MB}
          max={CODEX_OPTIMIZER_MAX_BYTES / BYTES_PER_MB}
          step="0.000001"
          value={draft}
          disabled={disabled}
          aria-label={t('codexOptimizer.budget', 'Maximum request size')}
          aria-describedby={`${id}-unit`}
          className="w-32 pr-7 text-right [&::-webkit-inner-spin-button]:appearance-none"
          onKeyDown={onAdjustmentKey}
          onChange={(event) => setDraft(event.target.value)}
        />
        <div className="absolute inset-y-px right-1 flex w-5 flex-col">
          <button
            type="button"
            aria-label={t('codexOptimizer.increase', 'Increase by 0.1 MB')}
            disabled={disabled || budgetBytes >= CODEX_OPTIMIZER_MAX_BYTES}
            className="grid flex-1 place-items-center rounded-sm hover:bg-muted disabled:opacity-40"
            onKeyDown={onAdjustmentKey}
            onClick={() => adjust(1)}
          >
            <ChevronUp className="size-3" />
          </button>
          <button
            type="button"
            aria-label={t('codexOptimizer.decrease', 'Decrease by 0.1 MB')}
            disabled={disabled || (draft !== '' && budgetBytes <= CODEX_OPTIMIZER_MIN_BYTES)}
            className="grid flex-1 place-items-center rounded-sm hover:bg-muted disabled:opacity-40"
            onKeyDown={onAdjustmentKey}
            onClick={() => adjust(-1)}
          >
            <ChevronDown className="size-3" />
          </button>
        </div>
      </div>
      <span id={`${id}-unit`} className="text-xs text-muted-foreground">
        MB
      </span>
      {changed && (
        <Button variant="ghost" size="xs" type="submit" disabled={disabled}>
          {t('codexOptimizer.save', 'Save')}
        </Button>
      )}
    </form>
  )
}
