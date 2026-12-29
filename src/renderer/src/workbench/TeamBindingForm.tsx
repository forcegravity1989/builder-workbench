import { LoaderCircle, Pencil, UsersRound } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { resolveTeamCollaborationError } from '../../../shared/team-collaboration-error'
import { TeamAuthStatusBar, TeamCollaborationErrorAlert } from './TeamAuthStatusBar'
import { TeamGroupSpaceCombobox } from './TeamGroupSpaceCombobox'
import { WelinkSyncBanner } from './TeamSettingsSkeleton'
import { useTeamGroupPicker, type TeamBindingSelection } from './use-team-group-picker'
import { useWelinkWaitPhase } from './use-welink-wait-phase'

export function TeamDirectoryReadFailure({
  switchButtonRef,
  reason,
  error,
  onSwitch,
  onRetry,
  onCloseDialog
}: {
  switchButtonRef: React.Ref<HTMLButtonElement>
  reason?: string | null
  error?: unknown
  onSwitch: () => void
  onRetry: () => void
  onCloseDialog?: () => void
}): React.JSX.Element {
  const alertAction = resolveTeamCollaborationError(error).action
  return (
    <div className="space-y-3">
      <TeamAuthStatusBar
        hideCliAction={alertAction === 'open-welink-integration'}
        onNavigateAway={onCloseDialog}
      />
      <TeamCollaborationErrorAlert
        prefix="WeLink 团队目录读取失败，已保留当前团队绑定。"
        error={error}
        fallbackReason={reason || '请检查本机 welink-cli 登录与内网连接后重试。'}
        onNavigateAway={onCloseDialog}
      />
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
  hideAuthStatus?: boolean
  multiple: boolean
  switching: boolean
  editedLocally: boolean
  loading: boolean
  failed: boolean
  failureReason?: string | null
  failureError?: unknown
  onCancel: () => void
  onSubmit: () => void
  onCloseDialog?: () => void
}

/**
 * Bind a team by picking its WeLink group by name. Both IDs the team directory
 * is keyed by are derived from the pick, so neither is ever typed by hand.
 */
export function TeamBindingForm({
  selections,
  onSelectionChange,
  excludedSpaceIds,
  hideAuthStatus = false,
  multiple,
  switching,
  editedLocally,
  loading,
  failed,
  failureReason,
  failureError,
  onCancel,
  onSubmit,
  onCloseDialog
}: TeamBindingFormProps): React.JSX.Element {
  const picker = useTeamGroupPicker((next) => {
    onSelectionChange(next ? (multiple ? [...selections, next] : [next]) : [])
  }, multiple)
  const submitWaitState = useWelinkWaitPhase(loading, switching ? 'switch' : 'bind')
  const canSubmit = selections.length > 0 && !loading && !picker.resolving
  const action = switching ? '确认修改' : '绑定团队'
  const alertAction = failed ? resolveTeamCollaborationError(failureError).action : null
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
      {!hideAuthStatus && (
        <TeamAuthStatusBar
          hideCliAction={alertAction === 'open-welink-integration'}
          onNavigateAway={onCloseDialog}
        />
      )}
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
          onNavigateAway={onCloseDialog}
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
        <TeamCollaborationErrorAlert
          prefix={
            switching
              ? 'WeLink 未能读取新团队目录，当前团队保持不变。'
              : 'WeLink 未能完成团队绑定：'
          }
          error={failureError}
          fallbackReason={failureReason || '请检查本机 welink-cli 登录状态与内网连接后重试。'}
          onNavigateAway={onCloseDialog}
          onRetry={canSubmit ? onSubmit : undefined}
        />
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
