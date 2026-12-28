import { getRepoTaskSourceContext } from '../task-source-context'
import { useAppStore } from '@/store'
import { createTaskPageCodeHubApi } from '@/lib/codehub-api'
import {
  getGitHubSourceTarget,
  getGitHubWorkItemRequestContext,
  listGitHubWorkItemsForRepo
} from '@/store/github/work-items/work-item-routing'
import { isCodeHubGitRemote } from '../../../../shared/codehub'
import { getRepoExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { Repo } from '../../../../shared/repository/repo-types'
import {
  seedWorkbenchTaskQuery,
  workbenchVersionTaskLabel
} from '../../../../shared/workbench/task-scope'
import { resolveMemberGoalId } from '../../../../shared/workbench/version-membership'
import {
  rememberGitHubIssueSource,
  repoOnTaskHost,
  type TaskReadHome
} from '../task-reference-repo'
import { createSnapshotCache, type SnapshotEntry } from '../snapshot-cache'
import type { CycleTaskReference } from './ports'

type Issue = { provider: 'github' | 'codehub'; repository: string; number: number; title: string }
type IssueRead = { issues: Issue[] | null; busy: boolean; error: string | null }

export const emptyMembershipRead: IssueRead = { issues: null, busy: false, error: null }
const cache = createSnapshotCache(() => emptyMembershipRead)

export function membershipRepo(
  repos: readonly Repo[],
  scope: TaskReadHome | null
): Repo | undefined {
  if (!scope) {
    return undefined
  }
  const matches = repos.filter((repo) => repo.id === scope.repoId && repoOnTaskHost(repo, scope))
  return matches.length === 1 ? matches[0] : undefined
}

export function membershipEntry(repo: Repo, version: string) {
  return cache(
    JSON.stringify([
      getRepoExecutionHostId(repo),
      repo.id,
      repo.path,
      repo.connectionId,
      repo.gitRemoteIdentity,
      repo.upstream,
      repo.issueSourcePreference,
      version
    ])
  )
}

async function queryVersionIssues(repo: Repo, version: string, force: boolean): Promise<Issue[]> {
  const label = workbenchVersionTaskLabel(version)
  if (isCodeHubGitRemote(repo.gitRemoteIdentity)) {
    if (label.includes(',')) {
      throw new Error('CodeHub 无法精确查询含逗号的版本标签')
    }
    const api = createTaskPageCodeHubApi(getRepoTaskSourceContext(repo, 'codehub'))
    const listing = await api.listTasks({
      repoPath: repo.path,
      repoId: repo.id,
      kind: 'issue',
      state: 'all',
      limit: 250,
      labels: [label]
    })
    if (listing.hasMore) {
      throw new Error('CodeHub 返回的版本 Issue 列表不完整')
    }
    const repository = `${listing.remote.host}/${listing.remote.project}`
    if (listing.items.some((item) => !item.labels.includes(label))) {
      throw new Error('CodeHub 返回了与本版标签不符的 Issue，请刷新')
    }
    return listing.items.map((item) => ({
      provider: 'codehub',
      repository,
      number: item.iid,
      title: item.title
    }))
  }

  const state = useAppStore.getState()
  const source = getRepoTaskSourceContext(repo, 'github')
  const target = getGitHubSourceTarget(state, repo, source)
  const context = getGitHubWorkItemRequestContext(state, target, repo.id, repo.path, source)
  const query = seedWorkbenchTaskQuery('is:issue', { version, references: [] })
  const issues = new Map<number, Issue>()
  let repository: string | undefined
  const limit = 100
  for (let page = 1; page <= 10; page++) {
    const listing = await listGitHubWorkItemsForRepo(context, {
      query,
      limit,
      page,
      ...(force ? { noCache: true } : {})
    })
    if (listing.errors?.issues) {
      throw new Error(listing.errors.issues.message)
    }
    const resolved = listing.sources.issues
    if (!resolved) {
      throw new Error('GitHub 未能解析本版 Issue 的来源仓库')
    }
    const name = `${resolved.host ?? 'github.com'}/${resolved.owner}/${resolved.repo}`
    if (repository && repository !== name) {
      throw new Error('GitHub 版本 Issue 查询期间切换了来源仓库')
    }
    repository = name
    rememberGitHubIssueSource(repo, name, resolved)
    for (const item of listing.items) {
      if (item.type !== 'issue' || !item.labels.includes(label)) {
        throw new Error('GitHub 返回了与本版标签不符的 Issue，请刷新')
      }
      if (issues.has(item.number)) {
        throw new Error('GitHub 版本 Issue 分页结果发生变化，请刷新')
      }
      issues.set(item.number, {
        provider: 'github',
        repository,
        number: item.number,
        title: item.title
      })
    }
    if (listing.items.length < limit) {
      return [...issues.values()]
    }
  }
  throw new Error('GitHub 版本 Issue 已达到搜索上限，无法确认完整列表')
}

export function refreshVersionIssues(repo: Repo, version: string, force = false): Promise<void> {
  const entry = membershipEntry(repo, version)
  return loadMembership(
    entry,
    force,
    async () => ({
      issues: await queryVersionIssues(repo, version, force),
      busy: false,
      error: null
    }),
    (current) => ({ ...current, busy: true }),
    (reason) => ({
      issues: null,
      busy: false,
      error: reason instanceof Error ? reason.message : String(reason)
    })
  )
}

export function loadMembership<T>(
  entry: SnapshotEntry<T>,
  force: boolean,
  query: () => Promise<T>,
  loading: (current: T) => T,
  failed: (reason: unknown) => T
): Promise<void> {
  if (entry.pending) {
    return force
      ? entry.pending.then(() => loadMembership(entry, force, query, loading, failed))
      : entry.pending
  }
  entry.publish(loading(entry.read()))
  entry.pending = query()
    .then(entry.publish, (reason) => entry.publish(failed(reason)))
    .finally(() => {
      entry.pending = null
    })
  return entry.pending
}

export function issueGoal(
  title: string,
  version: string,
  goalIds: ReadonlySet<string>,
  labels?: readonly string[]
) {
  const label = workbenchVersionTaskLabel(version)
  const canonical = labels
    ?.find((item) => item.toLowerCase() === label.toLowerCase())
    ?.slice(workbenchVersionTaskLabel('').length)
  return (
    resolveMemberGoalId(title, version, goalIds) ??
    (canonical && canonical !== version
      ? resolveMemberGoalId(title, canonical, goalIds)
      : undefined)
  )
}

export function versionIssueReferences(
  issues: readonly Issue[],
  version: string,
  goals: readonly { goalId: string }[]
): CycleTaskReference[] {
  const goalIds = new Set(goals.map((goal) => goal.goalId))
  return issues
    .map(({ title, ...issue }) => {
      const goalId = issueGoal(title, version, goalIds)
      return { ...issue, kind: 'issue' as const, ...(goalId ? { goalId } : {}) }
    })
    .sort((a, b) => a.number - b.number)
}

export async function readVersionMembership(
  scope: TaskReadHome,
  plan: { version: string; goals: readonly { goalId: string }[] },
  force = false
): Promise<CycleTaskReference[]> {
  const repo = membershipRepo(useAppStore.getState().repos, scope)
  if (!repo) {
    throw new Error('未找到本版所属仓库')
  }
  await refreshVersionIssues(repo, plan.version, force)
  const { issues, error } = membershipEntry(repo, plan.version).read()
  if (!issues) {
    throw new Error(error ?? '版本 Issue 未读到')
  }
  return versionIssueReferences(issues, plan.version, plan.goals)
}
