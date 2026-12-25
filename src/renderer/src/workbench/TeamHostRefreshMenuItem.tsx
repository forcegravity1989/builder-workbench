import { useSyncExternalStore } from 'react'
import { toast } from 'sonner'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { useAppStore } from '@/store'
import { formatTeamHostDirectoryFailure } from '../../../shared/team-host-refresh'
import { ErrorDetails } from './error-feedback'
import { hasSavedTeamHosts } from './team-host-labels'
import { hasTeamBinding, syncTeamHosts } from './team-hosts'

const refreshListeners = new Set<() => void>()
let refreshing = false
function subscribeToRefresh(listener: () => void): () => void {
  refreshListeners.add(listener)
  return () => refreshListeners.delete(listener)
}
function setRefreshing(value: boolean): void {
  if (refreshing === value) {
    return
  }
  refreshing = value
  refreshListeners.forEach((listener) => listener())
}
const reasons = {
  conflict: '无法确认主机归属',
  preserved: '旧主机仍在使用或已变更',
  save: '保存失败'
}

export function TeamHostRefreshMenuItem(): React.JSX.Element | null {
  const pending = useSyncExternalStore(subscribeToRefresh, () => refreshing)
  if (!hasTeamBinding()) {
    return null
  }
  const refresh = async (): Promise<void> => {
    if (refreshing) {
      return
    }
    setRefreshing(true)
    const hasSavedHosts = hasSavedTeamHosts(useAppStore.getState().runtimeEnvironments)
    const id = toast.message(
      hasSavedHosts ? '本机已保存的团队主机可用' : '本机暂无已确认的团队主机',
      {
        description: '正在后台核对最新目录，当前名单尚未校验。',
        duration: Infinity,
        dismissible: false
      }
    )
    try {
      const result = await syncTeamHosts({ refresh: true })
      setRefreshing(false)
      if (!result) {
        toast.dismiss(id)
        return
      }
      if (result.failed || result.failedTeams) {
        const details = result.failures
          ?.slice(0, 3)
          .map(({ name, reason }) => `${name}（${reasons[reason]}）`)
          .join('、')
        const description = [
          result.failedTeams && `${result.failedTeams} 个团队目录未读回。`,
          result.failed &&
            `${result.failed} 台主机未同步${details ? `，${details}` : ''}。请在「管理远程主机」核对后重试。`,
          `新增 ${result.added} 台，刷新 ${result.updated} 台。`
        ]
          .filter(Boolean)
          .join('')
        const summary = [...new Set(result.directoryFailures)].slice(0, 3).join(' ')
        toast.warning(`团队主机刷新未全部完成${summary ? `：${summary}` : '。'}`, {
          id,
          description,
          dismissible: true,
          duration: 10000
        })
        return
      }
      toast.success(
        result.added + result.updated > 0
          ? `团队主机已更新：新增 ${result.added} 台，刷新 ${result.updated} 台。`
          : '团队主机已是最新。',
        { id, description: undefined, dismissible: true, duration: 4000 }
      )
    } catch (cause) {
      setRefreshing(false)
      console.error('[team] refresh hosts failed', cause)
      const reason = formatTeamHostDirectoryFailure(cause)
      toast.error(`刷新团队主机失败：${reason}`, {
        id,
        dismissible: true,
        duration: 6000,
        description: <ErrorDetails detail={cause} />
      })
    } finally {
      setRefreshing(false)
    }
  }
  return (
    <DropdownMenuItem
      onSelect={(event) => {
        event.preventDefault()
        void refresh()
      }}
    >
      {pending ? '正在核对团队目录…' : '刷新团队主机'}
    </DropdownMenuItem>
  )
}
