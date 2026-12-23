import { toast } from 'sonner'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { formatTeamCollaborationError } from '../../../shared/team-collaboration-error'
import { ErrorDetails } from './error-feedback'
import { hasTeamBinding, syncTeamHosts } from './team-hosts'

let refreshing = false
const reasons = {
  conflict: '无法确认主机归属',
  preserved: '旧主机仍在使用或已变更',
  save: '保存失败'
}

/** Remote host menu entry that re-reads the team directory; hidden until a team is bound. */
export function TeamHostRefreshMenuItem(): React.JSX.Element | null {
  if (!hasTeamBinding()) {
    return null
  }
  const refresh = async (): Promise<void> => {
    if (refreshing) {
      return
    }
    refreshing = true
    const id = toast.loading('正在刷新团队主机…')
    try {
      const result = await syncTeamHosts({ refresh: true })
      if (result?.failed || result?.failedTeams) {
        const details = result.failures
          ?.slice(0, 3)
          .map(({ name, reason }) => `${name}（${reasons[reason]}）`)
          .join('、')
        const description = [
          result.failedTeams &&
            `${result.failedTeams} 个团队目录读取失败，请稍后重试，若持续失败请检查 WeLink 登录和群空间权限。`,
          result.failed &&
            `${result.failed} 台主机未同步${details ? `，${details}` : ''}。请在「管理远程主机」核对后重试。`
        ]
          .filter(Boolean)
          .join('')
        toast.warning(
          `团队主机刷新未全部完成，新增 ${result.added} 台，刷新 ${result.updated} 台。`,
          { id, description, duration: 10000 }
        )
        return
      }
      const changed = (result?.added ?? 0) + (result?.updated ?? 0)
      toast.success(
        changed > 0
          ? `团队主机已更新：新增 ${result?.added ?? 0} 台，刷新 ${result?.updated ?? 0} 台。`
          : '团队主机已是最新。',
        { id, duration: 4000 }
      )
    } catch (cause) {
      // The IPC wrapper text ("Error invoking remote method") is internal; keep it out of the primary copy.
      console.error('[team] refresh hosts failed', cause)
      const description = formatTeamCollaborationError(
        cause,
        '请确认已登录 WeLink 且网络可用，然后重试。'
      )
      toast.error('刷新团队主机失败', {
        id,
        duration: 6000,
        description: (
          <div>
            <div>{description}</div>
            <ErrorDetails detail={cause} />
          </div>
        )
      })
    } finally {
      refreshing = false
    }
  }
  return <DropdownMenuItem onSelect={() => void refresh()}>刷新团队主机</DropdownMenuItem>
}
