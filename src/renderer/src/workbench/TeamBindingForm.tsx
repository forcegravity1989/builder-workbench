import { LoaderCircle, Pencil, UsersRound } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { TeamGroupSpaceCombobox } from './TeamGroupSpaceCombobox'
import { WelinkSyncBanner } from './TeamSettingsSkeleton'
import { useTeamGroupPicker, type TeamBindingSelection } from './use-team-group-picker'
import { useWelinkWaitPhase } from './use-welink-wait-phase'

export function TeamDirectoryReadFailure({
  switchButtonRef,
  reason,
  onSwitch,
  onRetry
}: {
  switchButtonRef: React.Ref<HTMLButtonElement>
  reason?: string | null
  onSwitch: () => void
  onRetry: () => void
}): React.JSX.Element {
  return (
    <div className="space-y-3">
      <p className="text-sm text-destructive" role="alert">
        WeLink 团队目录读取失败，已保留当前团队绑定。{reason || '请检查 WeLink 连接或稍后重试。'}
      </p>
      <div className="flex flex-wrap justify-end gap-2">
        <Button ref={switchButtonRef} type="button" variant="ghost" onClick={onSwitch}>
          <Pencil />
          修改团队
        </Button>
        <Button type="button" onClick={onRetry}>
          重试读取团队目录
        </Button>
      </div>
    </div>
  )
}

type TeamBindingFormProps = {
  selections: TeamBindingSelection[]
  onSelectionChange: (next: TeamBindingSelection[]) => void
  excludedSpaceIds: string[]
  multiple: boolean
  switching: boolean
  editedLocally: boolean
  loading: boolean
  failed: boolean
  failureReason?: string | null
  onCancel: () => void
  onSubmit: () => void
}

/**
 * Bind a team by picking its WeLink group by name. Both IDs the team directory
 * is keyed by are derived from the pick, so neither is ever typed by hand.
 */
export function TeamBindingForm({
  selections,
  onSelectionChange,
  excludedSpaceIds,
  multiple,
  switching,
  editedLocally,
  loading,
  failed,
  failureReason,
  onCancel,
  onSubmit
}: TeamBindingFormProps): React.JSX.Element {
  const picker = useTeamGroupPicker((next) => {
    onSelectionChange(next ? (multiple ? [...selections, next] : [next]) : [])
  }, multiple)
  const submitWaitState = useWelinkWaitPhase(loading, switching ? 'switch' : 'bind')
  const canSubmit = selections.length > 0 && !loading && !picker.resolving
  const action = switching ? '确认修改' : '绑定团队'
  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault()
        if (canSubmit) {
          onSubmit()
        }
      }}
    >
      <div className="grid min-w-0 gap-1">
        <span className="text-sm">WeLink 群名称</span>
        <TeamGroupSpaceCombobox
          listState={picker.listState}
          options={picker.options}
          excludedSpaceIds={excludedSpaceIds}
          selections={selections}
          multiple={multiple}
          query={picker.query}
          resolving={picker.resolving}
          resolveFailure={picker.resolveFailure}
          disabled={loading}
          onQueryChange={picker.setQuery}
          onChoose={(space) => {
            if (multiple && selections.some((selection) => selection.spaceId === space.spaceId)) {
              onSelectionChange(
                selections.filter((selection) => selection.spaceId !== space.spaceId)
              )
            } else {
              picker.choose(space)
            }
          }}
          onRetry={picker.reload}
        />
      </div>
      {selections.map((selection) => (
        <p key={selection.spaceId} className="text-xs text-muted-foreground">
          {multiple && `${selection.name} · `}群 ID{' '}
          <span className="font-mono">{selection.groupId}</span> · 群空间 ID{' '}
          <span className="font-mono">{selection.spaceId}</span>
        </p>
      ))}
      {switching && (
        <p className="text-sm text-muted-foreground">
          已保存的远程主机会保留，可在「管理远程主机」移除。
        </p>
      )}
      {switching && editedLocally && <p className="text-sm">修改团队后将丢弃未保存的内容。</p>}
      {submitWaitState && (
        <WelinkSyncBanner waitState={submitWaitState} syncedNotice={null} errorNotice={null} />
      )}
      {failed && (
        <p className="text-sm text-destructive" role="alert">
          {switching
            ? failureReason
              ? `WeLink 未能读取新团队目录，当前团队保持不变。${failureReason}`
              : 'WeLink 未能读取新团队目录，当前团队保持不变。'
            : failureReason
              ? `WeLink 未能完成部分团队绑定：${failureReason}`
              : 'WeLink 未能完成部分团队绑定，请重试。'}
        </p>
      )}
      <div className="flex justify-end gap-2">
        {switching && (
          <Button type="button" variant="ghost" onClick={onCancel}>
            取消
          </Button>
        )}
        <Button type="submit" disabled={!canSubmit}>
          {loading || picker.resolving ? (
            <LoaderCircle className="animate-spin" />
          ) : !switching ? (
            <UsersRound />
          ) : null}
          {loading ? (switching ? '正在从 WeLink 读取…' : '正在连接 WeLink…') : action}
        </Button>
      </div>
    </form>
  )
}
