import React, { useCallback, useState } from 'react'
import { Check, ChevronsUpDown, LoaderCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList
} from '@/components/ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/lib/class-names'
import type {
  TeamGroupSpaceOption,
  TeamGroupSpaceResolveFailure
} from '../../../shared/team-group-discovery'
import { teamGroupSpaceDetail } from './team-group-search'
import { openW3AccountSettings } from './open-w3-account-settings'
import type { TeamBindingSelection, TeamGroupListState } from './use-team-group-picker'
import { useWelinkWaitPhase } from './use-welink-wait-phase'
import './team-settings-loading.css'

type TeamGroupSpaceComboboxProps = {
  listState: TeamGroupListState
  options: readonly TeamGroupSpaceOption[]
  excludedSpaceIds: string[]
  selections: TeamBindingSelection[]
  multiple?: boolean
  query: string
  resolving: boolean
  resolveFailure: TeamGroupSpaceResolveFailure | null
  disabled: boolean
  onQueryChange: (query: string) => void
  onChoose: (space: TeamGroupSpaceOption) => void
  onRetry: () => void
  onNavigateAway?: () => void
}

type FailureCopy = { message: string; needsW3Account: boolean }

// Why fixed strings rather than the raw error: a rejected OneBox call carries
// cookies, CSRF tokens and stack frames, none of which belong on screen. The
// reason the main process derived is the only thing shown.
function failureCopy(reason: TeamGroupSpaceResolveFailure, resolvingGroup: boolean): FailureCopy {
  const readFailure = resolvingGroup ? '无法获取所选群的信息' : '读不到群列表'
  switch (reason) {
    case 'w3-unconfigured':
      return {
        message: `客户端尚未配置 W3 账户，${readFailure}（仅影响群列表拉取，与本机 welink-cli 独立）。`,
        needsW3Account: true
      }
    case 'w3-not-signed-in':
      return {
        message: `客户端 W3 账户未登录，${readFailure}（仅影响群列表拉取，与本机 welink-cli 独立）。`,
        needsW3Account: true
      }
    case 'onebox-unauthorized':
      return {
        message: `客户端 W3 免密登录未通过 OneBox 校验，${readFailure}。`,
        needsW3Account: true
      }
    case 'rate-limit':
      return { message: 'OneBox 接口限流，稍后重试。', needsW3Account: false }
    case 'unreachable':
      return { message: '连不上 OneBox 群空间服务。', needsW3Account: false }
    case 'parse-failed':
      return {
        message: resolvingGroup
          ? '无法获取所选群的 ID，换一个群或稍后重试。'
          : 'OneBox 返回的群列表无法解析。',
        needsW3Account: false
      }
    case 'not-a-group-space':
      // Only a resolve can report this: the list already filters the spaces
      // that have no WeLink group behind them.
      return { message: '这个空间没有关联 WeLink 群，换一个群试试。', needsW3Account: false }
  }
}

function FailureBlock({
  reason,
  resolvingGroup,
  onNavigateAway
}: {
  reason: TeamGroupSpaceResolveFailure
  resolvingGroup: boolean
  onNavigateAway?: () => void
}): React.JSX.Element {
  const copy = failureCopy(reason, resolvingGroup)
  return (
    <div className="space-y-2 py-1" role="alert">
      <p className="text-xs text-destructive">{copy.message}</p>
      {copy.needsW3Account ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-7 text-xs"
          onClick={() => {
            onNavigateAway?.()
            openW3AccountSettings()
          }}
        >
          打开 W3 账户设置
        </Button>
      ) : null}
    </div>
  )
}

const GROUP_LIST_SKELETON_ROWS = [
  { titleWidth: 'w-44', subWidth: 'w-24' },
  { titleWidth: 'w-56', subWidth: 'w-20' },
  { titleWidth: 'w-36', subWidth: 'w-28' },
  { titleWidth: 'w-48', subWidth: 'w-20' }
] as const

function ListBody({
  listState,
  options,
  excludedSpaceIds,
  selections,
  onChoose
}: Pick<
  TeamGroupSpaceComboboxProps,
  'listState' | 'options' | 'excludedSpaceIds' | 'selections' | 'onChoose'
>): React.JSX.Element | null {
  const isLoading = listState.phase === 'idle' || listState.phase === 'loading'
  const waitState = useWelinkWaitPhase(isLoading, 'group-list')
  if (isLoading) {
    return (
      <div className="space-y-2 p-2.5" aria-busy="true">
        <div
          className="flex items-center gap-2 px-1 text-xs text-muted-foreground"
          role="status"
          aria-live="polite"
        >
          <span
            className="wb-team-pulse-dot"
            data-tone={waitState?.tone ?? 'neutral'}
            aria-hidden="true"
          />
          <span className="truncate">{waitState?.message ?? '正在从 WeLink 拉取可见群列表…'}</span>
        </div>
        <div className="space-y-1.5" aria-hidden="true">
          {GROUP_LIST_SKELETON_ROWS.map((row, index) => (
            <div key={index} className="space-y-1 rounded px-2 py-1.5">
              <div className={`wb-team-shimmer h-3 rounded ${row.titleWidth}`} />
              <div className={`wb-team-shimmer h-2.5 rounded ${row.subWidth}`} />
            </div>
          ))}
        </div>
      </div>
    )
  }
  if (listState.phase === 'failed') {
    return null
  }
  return (
    <>
      <CommandList>
        <CommandEmpty>没有匹配的群。</CommandEmpty>
        {options.map((space) => {
          const isSelected = selections.some((selection) => selection.spaceId === space.spaceId)
          const alreadyAdded = excludedSpaceIds.includes(space.spaceId)
          const detail = teamGroupSpaceDetail(space)
          const indistinguishable = listState.spaces.some(
            (other) =>
              other.spaceId !== space.spaceId &&
              other.name === space.name &&
              teamGroupSpaceDetail(other) === detail
          )
          return (
            <CommandItem
              key={space.spaceId}
              value={space.spaceId}
              disabled={alreadyAdded}
              onSelect={() => onChoose(space)}
              className="items-center gap-2 px-3 py-1.5 text-xs"
            >
              <Check className={cn('size-3 shrink-0', isSelected ? 'opacity-70' : 'opacity-0')} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-xs">{space.name}</span>
                {detail ? (
                  <span className="mt-0.5 block truncate text-[10px] text-muted-foreground">
                    {detail}
                  </span>
                ) : null}
                {indistinguishable ? (
                  <span className="mt-0.5 block break-all text-[10px] text-muted-foreground">
                    群空间 ID {space.spaceId}
                  </span>
                ) : null}
              </span>
              {alreadyAdded && <span className="text-muted-foreground">已添加</span>}
            </CommandItem>
          )
        })}
      </CommandList>
      {listState.truncated ? (
        <p className="border-t border-border px-3 py-2 text-[10px] text-muted-foreground">
          群数量超过上限，只列出最近的一部分；搜索也仅覆盖已列出的群。
        </p>
      ) : null}
    </>
  )
}

/**
 * The single input that replaces the two manual ID fields: pick a WeLink group
 * by name and both IDs are derived. The list arrives once from OneBox and is
 * narrowed locally, so an empty query still lets the user scroll every name.
 */
export function TeamGroupSpaceCombobox({
  listState,
  options,
  excludedSpaceIds,
  selections,
  multiple,
  query,
  resolving,
  resolveFailure,
  disabled,
  onQueryChange,
  onChoose,
  onRetry,
  onNavigateAway
}: TeamGroupSpaceComboboxProps): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const resolveWaitState = useWelinkWaitPhase(resolving, 'group-resolve')
  const listFailure = listState.phase === 'failed' ? listState.reason : null
  const failure = listFailure ?? resolveFailure

  const handleOpenChange = useCallback(
    (nextOpen: boolean) => {
      setOpen(nextOpen)
      onQueryChange('')
      if (nextOpen) {
        onRetry()
      }
    },
    [onQueryChange, onRetry]
  )

  const handleChoose = useCallback(
    (space: TeamGroupSpaceOption) => {
      // Close on choose like the approved prototype: the read-only ID line
      // underneath is what the user reads next, and the panel would cover it.
      if (!disabled && !resolving) {
        if (!multiple) {
          setOpen(false)
          onQueryChange('')
        }
        onChoose(space)
      }
    },
    [disabled, multiple, onChoose, onQueryChange, resolving]
  )

  return (
    <>
      <Popover open={open && listFailure === null} onOpenChange={handleOpenChange}>
        <PopoverTrigger asChild>
          <Button
            type="button"
            variant="outline"
            role="combobox"
            aria-label="WeLink 群名称"
            disabled={disabled}
            className="h-9 w-full justify-between gap-2 px-3 text-sm font-normal"
          >
            {resolving ? (
              <span className="inline-flex min-w-0 items-center gap-2 text-muted-foreground">
                <LoaderCircle className="size-3.5 shrink-0 animate-spin" />
                <span className="truncate">
                  {resolveWaitState?.message ?? '正在从 WeLink 获取群空间信息…'}
                </span>
              </span>
            ) : selections.length ? (
              <span className="min-w-0 truncate">
                {multiple ? `已选择 ${selections.length} 个群` : selections[0].name}
              </span>
            ) : (
              <span className="text-muted-foreground">选择 WeLink 群</span>
            )}
            <ChevronsUpDown className="size-3.5 shrink-0 opacity-50" />
          </Button>
        </PopoverTrigger>
        {/* Group names run to 65 characters, so the panel is wider than the trigger's minimum.
          wheelScroll: the dialog's Radix scroll lock swallows native wheel events over
          portaled popovers, and TC01 requires scrolling the whole list without typing. */}
        <PopoverContent
          align="start"
          wheelScroll
          className="w-[min(420px,calc(100vw-1rem))] min-w-[var(--radix-popover-trigger-width)] p-0"
        >
          <Command shouldFilter={false}>
            <CommandInput
              autoFocus
              placeholder="搜索群名称"
              value={query}
              onValueChange={onQueryChange}
              className="text-xs"
            />
            <ListBody
              listState={listState}
              options={options}
              excludedSpaceIds={excludedSpaceIds}
              selections={selections}
              onChoose={handleChoose}
            />
          </Command>
        </PopoverContent>
      </Popover>
      {failure && (
        <FailureBlock
          reason={failure}
          resolvingGroup={listFailure === null}
          onNavigateAway={onNavigateAway}
        />
      )}
    </>
  )
}
