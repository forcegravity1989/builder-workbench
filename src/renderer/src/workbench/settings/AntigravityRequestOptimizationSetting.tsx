import { useBlueZoneConfirmation } from '@/workbench/use-blue-zone-confirmation'
import { ChevronDown, ChevronUp, Info } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import {
  ANTIGRAVITY_AUTO_COMPACT_MAX_TOKENS,
  ANTIGRAVITY_AUTO_COMPACT_MIN_TOKENS,
  ANTIGRAVITY_AUTO_COMPACT_PRESET_220K,
  ANTIGRAVITY_AUTO_COMPACT_PRESET_450K,
  type AntigravityRequestOptimizerPatch,
  type AntigravityRequestOptimizerState
} from '../../../../shared/workbench/antigravity-request-optimizer'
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
import { AntigravityRequestDiagnostics } from './AntigravityRequestDiagnostics'

const TOKENS_PER_K = 1000
const MIN_K = ANTIGRAVITY_AUTO_COMPACT_MIN_TOKENS / TOKENS_PER_K
const MAX_K = ANTIGRAVITY_AUTO_COMPACT_MAX_TOKENS / TOKENS_PER_K

export function AntigravityRequestOptimizationSetting(): React.JSX.Element {
  const t = useTranslate()
  const [value, setValue] = useState<AntigravityRequestOptimizerState | null>(null)
  const [pendingEnabled, setPendingEnabled] = useState<boolean | undefined>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [revision, setRevision] = useState(0)
  const request = useRef(0)
  const confirmRisk = useBlueZoneConfirmation()
  const writing = useRef(false)
  const masterId = useId()
  const childrenId = useId()
  const label = t('antigravityOptimizer.title', 'Request optimization')
  const unknownError = t(
    'antigravityOptimizer.unavailable',
    'Could not read Antigravity request optimization settings.'
  )

  useEffect(() => {
    let cancelled = false
    const id = ++request.current
    void window.api.antigravityRequestOptimizer.read().then(
      (state) => {
        if (!cancelled && id === request.current) {
          setError(null)
          setValue(state)
        }
      },
      (cause: unknown) => {
        if (!cancelled && id === request.current) {
          setValue(null)
          setError(readIpcErrorMessage(cause) ?? unknownError)
        }
      }
    )
    return () => {
      cancelled = true
    }
  }, [revision, unknownError])

  async function apply(patch: AntigravityRequestOptimizerPatch): Promise<void> {
    if (writing.current) {
      return
    }
    if (patch.enabled && confirmRisk && !(await confirmRisk())) {
      return
    }
    writing.current = true
    const id = ++request.current
    setPendingEnabled(patch.enabled)
    setBusy(true)
    setError(null)
    try {
      const state = await window.api.antigravityRequestOptimizer.apply(patch)
      if (id === request.current) {
        setValue(state)
      }
    } catch (cause) {
      if (id === request.current) {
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
                aria-label={t(
                  'antigravityOptimizer.scopeLabel',
                  'What does Antigravity request optimization do?'
                )}
                className="grid size-5 place-items-center rounded text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
              >
                <Info className="size-3.5" />
              </button>
            </TooltipTrigger>
            <TooltipContent className="max-w-xs">
              {t(
                'antigravityOptimizer.scope',
                'Routes Antigravity requests through an in-process incremental gzip relay to shrink multi-turn payloads and delay compaction. New sessions apply changes immediately; explicit MONICA_ANTIGRAVITY_GZIP_RELAY env var overrides this toggle.'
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
                    ? t('antigravityOptimizer.enabling', 'Enabling…')
                    : t('antigravityOptimizer.disabling', 'Disabling…')}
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
            <Button
              variant="ghost"
              size="xs"
              disabled={busy}
              onClick={() => {
                setError(null)
                setRevision((previous) => previous + 1)
              }}
            >
              {t('antigravityOptimizer.retry', 'Read again')}
            </Button>
          ) : (
            <span role="status" className="text-xs text-muted-foreground">
              {t('antigravityOptimizer.reading', 'Reading…')}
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
            <AutoCompactThresholdSetting
              tokens={value.autoCompactTokens}
              disabled={busy}
              onSave={(autoCompactTokens) => void apply({ autoCompactTokens })}
            />
            <AntigravityRequestDiagnostics disabled={busy} />
          </>
        )}
      </div>
    </div>
  )
}

function AutoCompactThresholdSetting({
  tokens,
  disabled,
  onSave
}: {
  tokens: number
  disabled: boolean
  onSave: (tokens: number) => void
}): React.JSX.Element {
  const t = useTranslate()
  const label = t('antigravityOptimizer.autoCompactThreshold', 'Auto-compact threshold')
  const [customForTokens, setCustomForTokens] = useState<number | null>(null)
  const preset =
    tokens === ANTIGRAVITY_AUTO_COMPACT_PRESET_220K ||
    tokens === ANTIGRAVITY_AUTO_COMPACT_PRESET_450K ||
    tokens === 0
      ? tokens
      : 'custom'
  if (customForTokens !== null && customForTokens !== tokens) {
    setCustomForTokens(null)
  }
  const choice = customForTokens === tokens ? 'custom' : preset

  return (
    <SettingsRow
      label={label}
      labelAccessory={
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              aria-label={t(
                'antigravityOptimizer.thresholdInfoLabel',
                'How does auto-compact threshold work?'
              )}
              className="grid size-5 place-items-center rounded text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Info className="size-3.5" />
            </button>
          </TooltipTrigger>
          <TooltipContent className="max-w-xs">
            {t(
              'antigravityOptimizer.thresholdInfo',
              'Automatically runs /compact when session context reaches this token count. Turning the token threshold off still keeps the 1 MB wire-budget safety net active.'
            )}
          </TooltipContent>
        </Tooltip>
      }
      description={
        choice === 0
          ? t(
              'antigravityOptimizer.wireBudgetFallback',
              'Token threshold is off; the 1 MB wire-budget fallback remains active.'
            )
          : undefined
      }
      control={
        <div className="flex flex-col items-end gap-2">
          <SettingsSegmentedControl<number | 'custom'>
            ariaLabel={label}
            size="sm"
            value={choice}
            options={[
              { value: ANTIGRAVITY_AUTO_COMPACT_PRESET_220K, label: '220K', disabled },
              { value: ANTIGRAVITY_AUTO_COMPACT_PRESET_450K, label: '450K', disabled },
              {
                value: 'custom',
                label: t('antigravityOptimizer.custom', 'Custom'),
                disabled
              },
              { value: 0, label: t('antigravityOptimizer.off', 'Off'), disabled }
            ]}
            onChange={(next) => {
              if (next === 'custom') {
                setCustomForTokens(tokens)
              } else if (next === tokens) {
                setCustomForTokens(null)
              } else {
                onSave(next)
              }
            }}
          />
          {choice === 'custom' && (
            <CustomThresholdInput
              key={tokens}
              tokens={tokens > 0 ? tokens : ANTIGRAVITY_AUTO_COMPACT_PRESET_450K}
              savedTokens={tokens}
              disabled={disabled}
              onSave={onSave}
            />
          )}
        </div>
      }
    />
  )
}

function CustomThresholdInput({
  tokens,
  savedTokens,
  disabled,
  onSave
}: {
  tokens: number
  savedTokens: number
  disabled: boolean
  onSave: (tokens: number) => void
}): React.JSX.Element {
  const t = useTranslate()
  const id = useId()
  const inputRef = useRef<HTMLInputElement>(null)
  const [draft, setDraft] = useState(String(Math.round(tokens / TOKENS_PER_K)))
  const parsedK = Number(draft)
  const nextTokens = Math.round(parsedK * TOKENS_PER_K)
  const valid =
    draft.trim() !== '' &&
    Number.isFinite(nextTokens) &&
    nextTokens >= ANTIGRAVITY_AUTO_COMPACT_MIN_TOKENS &&
    nextTokens <= ANTIGRAVITY_AUTO_COMPACT_MAX_TOKENS
  const changed = valid && nextTokens !== savedTokens

  function adjust(direction: number): void {
    const start = draft && Number.isFinite(nextTokens) ? nextTokens : tokens
    const clamped = Math.min(
      ANTIGRAVITY_AUTO_COMPACT_MAX_TOKENS,
      Math.max(ANTIGRAVITY_AUTO_COMPACT_MIN_TOKENS, start + direction * 10 * TOKENS_PER_K)
    )
    setDraft(String(Math.round(clamped / TOKENS_PER_K)))
    inputRef.current?.focus()
  }

  function onAdjustmentKey(event: React.KeyboardEvent<HTMLElement>): void {
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault()
      adjust(event.key === 'ArrowUp' ? 1 : -1)
    }
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <form
        className="flex items-center gap-1.5"
        onSubmit={(event) => {
          event.preventDefault()
          if (changed && !disabled) {
            onSave(nextTokens)
          }
        }}
      >
        <div className="relative">
          <Input
            ref={inputRef}
            type="number"
            density="compact"
            adornment="trailing"
            id={id}
            required
            min={MIN_K}
            max={MAX_K}
            step="10"
            value={draft}
            disabled={disabled}
            aria-label={t('antigravityOptimizer.customInputLabel', 'Custom auto-compact threshold')}
            aria-describedby={`${id}-unit`}
            className="w-28 text-right [&::-webkit-inner-spin-button]:appearance-none"
            onKeyDown={onAdjustmentKey}
            onChange={(event) => setDraft(event.target.value)}
          />
          <div className="absolute inset-y-px right-1 flex w-5 flex-col">
            <button
              type="button"
              aria-label={t('antigravityOptimizer.increase', 'Increase by 10K')}
              disabled={disabled || nextTokens >= ANTIGRAVITY_AUTO_COMPACT_MAX_TOKENS}
              className="grid flex-1 place-items-center rounded-sm hover:bg-muted disabled:opacity-40"
              onKeyDown={onAdjustmentKey}
              onClick={() => adjust(1)}
            >
              <ChevronUp className="size-3" />
            </button>
            <button
              type="button"
              aria-label={t('antigravityOptimizer.decrease', 'Decrease by 10K')}
              disabled={
                disabled || (draft !== '' && nextTokens <= ANTIGRAVITY_AUTO_COMPACT_MIN_TOKENS)
              }
              className="grid flex-1 place-items-center rounded-sm hover:bg-muted disabled:opacity-40"
              onKeyDown={onAdjustmentKey}
              onClick={() => adjust(-1)}
            >
              <ChevronDown className="size-3" />
            </button>
          </div>
        </div>
        <span id={`${id}-unit`} className="text-xs text-muted-foreground">
          K tokens
        </span>
        {changed && (
          <Button variant="ghost" size="xs" type="submit" disabled={disabled}>
            {t('antigravityOptimizer.save', 'Save')}
          </Button>
        )}
      </form>
      {!valid && (
        <span role="alert" className="text-[11px] text-destructive">
          {t('antigravityOptimizer.rangeHint', 'Enter a value between 50K and 2000K tokens.')}
        </span>
      )}
    </div>
  )
}
