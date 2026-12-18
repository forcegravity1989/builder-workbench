import { Eye, EyeOff } from 'lucide-react'
import { useLayoutEffect, useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { isMainWindow } from '@/lib/workspace/ownership/window-ownership-identity'
import type { ProviderSummary } from '../../../../shared/workbench/agent-model-connection'
import { modelConnectionCall } from './model-connection-data'
import { BUILT_IN_KEY_STATUS, SettingField } from './model-connection-ui'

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
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="icon-xs"
          className="amc-input-action shadow-none"
          disabled={disabled}
          aria-label={label}
          aria-pressed={pressed}
          onClick={onClick}
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent lang="zh">{label}</TooltipContent>
    </Tooltip>
  )
}

export function ProviderKeyField({
  builtIn,
  available,
  busy,
  customKey,
  customReady,
  onChange
}: {
  builtIn: ProviderSummary | undefined
  available: boolean
  busy: boolean
  customKey: string
  customReady: boolean
  onChange(value: string): void
}): React.JSX.Element {
  const [visible, setVisible] = useState(false)
  const [builtInKey, setBuiltInKey] = useState<{ key: string; keyHint: string } | null>(null)
  const [loading, setLoading] = useState(false)
  const id = builtIn?.id
  const revision = builtIn?.revision
  const mask = builtIn?.keyHint
  const status = builtIn?.builtIn
  const canRead = isMainWindow() && available && status === 'ready' && !!mask

  useLayoutEffect(() => {
    if (!id) {
      return
    }
    let generation = 0
    let started = false
    function clear(): void {
      generation++
      started = false
      setBuiltInKey(null)
      setVisible(false)
      setLoading(false)
    }
    function read(): void {
      if (!canRead || !id || revision === undefined || started) {
        return
      }
      started = true
      const current = ++generation
      setLoading(true)
      void modelConnectionCall((api) =>
        api.readProviderKey({ id, expectedRevision: revision })
      ).then((result) => {
        if (current !== generation) {
          return
        }
        setLoading(false)
        if (result.ok && result.value.key) {
          setBuiltInKey(result.value)
        } else {
          toast.error('无法读取 API 密钥', {
            description:
              !result.ok && result.code === 'conflict'
                ? '提供商已变更，请重新打开编辑弹窗。'
                : '核对建木登录后重试。'
          })
        }
      })
    }
    clear()
    if (document.hasFocus()) {
      read()
    }
    window.addEventListener('blur', clear)
    window.addEventListener('focus', read)
    return () => {
      generation++
      window.removeEventListener('blur', clear)
      window.removeEventListener('focus', read)
    }
  }, [id, revision, canRead, mask])

  const builtInDisplay =
    visible && canRead && builtInKey ? builtInKey.key : (builtInKey?.keyHint ?? mask ?? '')
  const label = visible ? '隐藏 API 密钥' : '显示 API 密钥'

  return (
    <SettingField label="API 密钥">
      {(fieldId) => (
        <div className="amc-input-with-action">
          <Input
            id={fieldId}
            type={builtIn || visible ? 'text' : 'password'}
            autoComplete="new-password"
            spellCheck={false}
            maxLength={8192}
            readOnly={!!builtIn}
            disabled={!builtIn && (busy || !customReady)}
            aria-busy={loading || undefined}
            placeholder={
              loading
                ? '正在读取 API 密钥…'
                : status
                  ? BUILT_IN_KEY_STATUS[status]
                  : customReady
                    ? '留空则由智能体自行管理认证'
                    : '正在读取 API 密钥…'
            }
            value={builtIn ? builtInDisplay : customKey}
            onChange={builtIn ? undefined : (event) => onChange(event.currentTarget.value)}
          />
          <ProviderFieldAction
            label={label}
            pressed={visible}
            disabled={busy || (builtIn ? !canRead || !builtInKey : !customReady)}
            onClick={() => setVisible(!visible)}
          >
            {visible ? <EyeOff /> : <Eye />}
          </ProviderFieldAction>
        </div>
      )}
    </SettingField>
  )
}
