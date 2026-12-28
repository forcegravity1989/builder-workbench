import { Eye, EyeOff } from 'lucide-react'
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import type {
  PreparedProviderKey,
  ProviderSummary
} from '../../../../shared/workbench/agent-model-connection'
import type { ProviderKeyHint } from '../../../../shared/workbench/provider-key-mask'
import { MaskedProviderKey } from './MaskedProviderKey'
import { formatBuiltInKeyStatus, SettingField } from './model-connection-ui'

export function ProviderFieldAction({
  label,
  children,
  disabled,
  pressed,
  onClick
}: {
  label: string
  children: ReactNode
  disabled?: boolean
  pressed?: boolean
  onClick(): void
}): React.JSX.Element {
  return (
    <Tooltip>
      <span className="amc-input-action">
        <TooltipTrigger asChild>
          <Button
            type="button"
            variant="outline"
            size="icon-xs"
            disabled={disabled}
            aria-label={label}
            aria-pressed={pressed}
            onClick={onClick}
          >
            {children}
          </Button>
        </TooltipTrigger>
      </span>
      <TooltipContent lang="zh">{label}</TooltipContent>
    </Tooltip>
  )
}

export function ProviderKeyField({
  builtIn,
  prepared,
  refreshing,
  busy,
  lockEditing,
  customKey,
  customHint,
  onChange
}: {
  builtIn: ProviderSummary | undefined
  prepared: PreparedProviderKey | null
  refreshing?: 'cached'
  busy: boolean
  lockEditing?: boolean
  customKey: string
  customHint: ProviderKeyHint | null
  onChange(value: string): void
}): React.JSX.Element {
  const [visible, setVisible] = useState(false)
  const [editing, setEditing] = useState(false)
  const overlay = useRef<HTMLSpanElement>(null)
  const status = builtIn?.builtIn
  const builtInValue = status === 'ready' ? prepared?.key : undefined
  const canShow = builtIn
    ? Boolean(builtInValue || (status === 'ready' && refreshing === 'cached'))
    : !!customKey
  const revealed = visible && canShow

  useLayoutEffect(() => {
    if (!canShow) {
      setVisible(false)
    }
  }, [canShow])

  const isBuiltIn = builtIn !== undefined
  useLayoutEffect(() => {
    if (!isBuiltIn) {
      return
    }
    const hide = (): void => setVisible(false)
    window.addEventListener('blur', hide)
    return () => window.removeEventListener('blur', hide)
  }, [isBuiltIn])

  const hint = builtIn
    ? status === 'ready' && (!builtInValue || !revealed)
      ? (prepared?.keyHint ?? builtIn.keyHint)
      : null
    : !revealed && (!editing || lockEditing)
      ? customHint
      : null
  const label = revealed ? '隐藏 API 密钥' : '显示 API 密钥'

  return (
    <SettingField label="API 密钥">
      {(fieldId) => (
        <div
          className="amc-input-with-action"
          onWheel={(event) => {
            if (overlay.current) {
              overlay.current.scrollLeft += event.deltaX || (event.shiftKey ? event.deltaY : 0)
            }
          }}
        >
          <Input
            id={fieldId}
            type={builtIn || revealed ? 'text' : 'password'}
            autoComplete="new-password"
            spellCheck={false}
            maxLength={8192}
            readOnly={!!builtIn || lockEditing}
            disabled={!builtIn && busy}
            aria-describedby={hint ? `${fieldId}-mask` : undefined}
            data-masked={hint ? '' : undefined}
            placeholder={
              status
                ? formatBuiltInKeyStatus(status, builtIn?.builtInFailure)
                : '留空则由智能体自行管理认证'
            }
            onKeyDown={(event) => {
              if (!builtIn || !overlay.current) {
                return
              }
              const viewport = overlay.current
              if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
                event.preventDefault()
                viewport.scrollLeft += event.key === 'ArrowRight' ? 32 : -32
              } else if (event.key === 'Home' || event.key === 'End') {
                event.preventDefault()
                viewport.scrollLeft = event.key === 'Home' ? 0 : viewport.scrollWidth
              }
            }}
            value={builtIn ? (revealed ? (builtInValue ?? '') : '') : customKey}
            onChange={builtIn ? undefined : (event) => onChange(event.currentTarget.value)}
            onFocus={builtIn ? undefined : () => setEditing(true)}
            onBlur={builtIn ? undefined : () => setEditing(false)}
          />
          {hint && (
            <span ref={overlay} id={`${fieldId}-mask`} className="amc-key-overlay">
              <MaskedProviderKey hint={hint} />
            </span>
          )}
          <ProviderFieldAction
            label={label}
            pressed={revealed}
            disabled={busy || !canShow}
            onClick={() => setVisible(!revealed)}
          >
            {revealed ? <EyeOff /> : <Eye />}
          </ProviderFieldAction>
        </div>
      )}
    </SettingField>
  )
}
