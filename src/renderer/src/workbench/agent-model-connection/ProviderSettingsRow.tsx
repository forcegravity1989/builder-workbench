import { Pencil, RefreshCw, Trash2 } from 'lucide-react'
import { useRef, type ReactNode } from 'react'
import { SettingsNavigationChevron } from '@/components/settings/form-controls/SettingsNavigationRow'
import { SETTINGS_GROUP_ROW_BLEED_CLASS } from '@/components/settings/section-layout/SettingsGroup'
import {
  SETTINGS_PROVIDER_ROW_ACTION_GAP_CLASS,
  SETTINGS_PROVIDER_ROW_CHEVRON_INSET_CLASS,
  SETTINGS_PROVIDER_ROW_HEIGHT_CLASS
} from '@/components/settings/section-layout/settings-provider-row-layout'
import { cn } from '@/lib/class-names'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger
} from '@/components/ui/context-menu'

export function ProviderSettingsRow({
  id,
  name,
  disabled,
  inUse,
  identity,
  shortcuts,
  onReadKey,
  onEdit,
  onDelete
}: {
  id: string
  name: string
  disabled: boolean
  inUse: boolean
  identity: ReactNode
  shortcuts?: ReactNode
  onReadKey?(): void
  onEdit(): void
  onDelete(): void
}): React.JSX.Element {
  const editButton = useRef<HTMLButtonElement>(null)
  const openingDialog = useRef(false)
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild disabled={disabled && !onReadKey}>
        <div className="amc-provider-list-row border-t border-border">
          <button
            ref={editButton}
            type="button"
            className={cn(
              'amc-provider-hit outline-none enabled:cursor-pointer enabled:hover:bg-accent enabled:hover:text-accent-foreground dark:enabled:hover:bg-accent/50 focus-visible:bg-accent focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring',
              SETTINGS_GROUP_ROW_BLEED_CLASS,
              SETTINGS_PROVIDER_ROW_HEIGHT_CLASS
            )}
            data-provider-edit={id}
            aria-label={`编辑 ${name}`}
            aria-haspopup="dialog"
            disabled={disabled}
            onClick={onEdit}
          >
            {identity}
            <span
              className={cn(
                'amc-provider-chevron self-start pt-3 @min-[596px]/providers:self-center @min-[596px]/providers:pt-0',
                SETTINGS_PROVIDER_ROW_CHEVRON_INSET_CLASS
              )}
            >
              <SettingsNavigationChevron />
            </span>
          </button>
          {shortcuts && (
            <div
              className={cn(
                'amc-provider-links mt-3 self-start @min-[596px]/providers:mt-0 @min-[596px]/providers:self-center',
                SETTINGS_PROVIDER_ROW_ACTION_GAP_CLASS
              )}
            >
              {shortcuts}
            </div>
          )}
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent
        lang="zh"
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          if (!openingDialog.current) {
            editButton.current?.focus()
          }
          openingDialog.current = false
        }}
      >
        {onReadKey && (
          <ContextMenuItem aria-label="重新读取 API 密钥" onSelect={onReadKey}>
            <RefreshCw aria-hidden="true" />
            重新读取
          </ContextMenuItem>
        )}
        <ContextMenuItem
          disabled={disabled}
          onSelect={() => {
            openingDialog.current = true
            onEdit()
          }}
        >
          <Pencil aria-hidden="true" />
          编辑
        </ContextMenuItem>
        <ContextMenuItem
          variant="destructive"
          disabled={disabled || inUse}
          onSelect={() => {
            openingDialog.current = true
            onDelete()
          }}
        >
          <Trash2 aria-hidden="true" />
          {inUse ? '删除（仍被智能体使用）' : '删除'}
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  )
}

export function ProviderRemoveButton({
  inUse,
  disabled,
  onRemove
}: {
  inUse?: boolean
  disabled: boolean
  onRemove(opener: HTMLButtonElement): void
}): React.JSX.Element {
  const button = (
    <Button
      type="button"
      variant="destructive"
      size="sm"
      disabled={inUse || disabled}
      onClick={(event) => onRemove(event.currentTarget)}
    >
      移除
    </Button>
  )
  return inUse ? (
    <Tooltip>
      <TooltipTrigger asChild>
        <span tabIndex={0} aria-label="提供商仍被智能体使用">
          {button}
        </span>
      </TooltipTrigger>
      <TooltipContent lang="zh">先解除智能体接入或更换提供商</TooltipContent>
    </Tooltip>
  ) : (
    button
  )
}
