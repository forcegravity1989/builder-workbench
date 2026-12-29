import { selectWorktreesByRepo } from '@/store/workspaces/catalog/workspace-record-fields'
import { useAppStore } from '@/store'
import { activateAndRevealWorktree } from '@/lib/workspace/activation/worktree-activation'
import { getWorktreeVisitTimestamp } from '@/lib/workspace/activation/worktree-visit-recency'
import type { Repo } from '../../../shared/repository/repo-types'
import { getRepoExecutionHostId } from '../../../shared/execution-host/execution-host'
import { worktreeMatchesHost } from '@/store/slices/worktrees/listing/worktree-host-ownership'
import { closeProjectPage } from './project-page-state'

// Use the same host-qualified visit order as the workspace picker without
// fetching every linked checkout. Only the selected repo needs a fresh read.
export function recentProjectRepo(repos: readonly Repo[]): Repo | undefined {
  const state = useAppStore.getState()
  const trees = selectWorktreesByRepo(state)
  let selected = repos[0]
  let latest = 0
  for (const repo of repos) {
    for (const tree of trees[repo.id] ?? []) {
      if (tree.isArchived || !worktreeMatchesHost(tree, getRepoExecutionHostId(repo))) {
        continue
      }
      const visited = getWorktreeVisitTimestamp(state.lastVisitedAtByWorktreeId, tree)
      if (visited && visited > latest) {
        selected = repo
        latest = visited
      }
    }
  }
  return selected
}

export async function continueProjectWork(
  repo: Repo,
  filterRepoIds?: readonly string[]
): Promise<void> {
  const hostId = getRepoExecutionHostId(repo)
  const refreshed = await useAppStore
    .getState()
    .fetchWorktrees(repo.id, { executionHostId: hostId, requireAuthoritative: true })
  if (!refreshed) {
    throw new Error('项目所在主机暂不可用，请恢复连接后重试')
  }
  const state = useAppStore.getState()
  const trees = (selectWorktreesByRepo(state)[repo.id] ?? []).filter(
    (tree) => !tree.isArchived && worktreeMatchesHost(tree, hostId)
  )
  const latest = [...trees].sort(
    (a, b) =>
      (getWorktreeVisitTimestamp(state.lastVisitedAtByWorktreeId, b) ?? 0) -
      (getWorktreeVisitTimestamp(state.lastVisitedAtByWorktreeId, a) ?? 0)
  )
  const visited = latest.find((tree) =>
    getWorktreeVisitTimestamp(state.lastVisitedAtByWorktreeId, tree)
  )
  const tree = visited ?? trees.find((item) => item.isMainWorktree) ?? trees[0]
  if (!tree) {
    throw new Error('未找到工作区，请从原生项目菜单新建工作区')
  }
  const result = activateAndRevealWorktree(tree.id, {
    executionHostId: hostId,
    ...(tree.isMainWorktree ? { navigationIntent: 'user-open' as const } : {})
  })
  if (!result) {
    throw new Error('工作区未能打开，请核对原生工作区列表')
  }
  if (filterRepoIds) {
    useAppStore.getState().setFilterRepoIds([...new Set(filterRepoIds)])
  }
  closeProjectPage()
}
