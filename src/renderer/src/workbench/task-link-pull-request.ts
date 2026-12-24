import { useAppStore } from '@/store'
import {
  getGitHubOperationExpectedAccount,
  resolveGitHubOperationScope
} from '@/lib/work-items/github/useGitHubOperationScope'
import { ensureWorkItemDetailsFetch } from '@/components/github-item-dialog/load-item-details/work-item-details-fetch-settle'
import {
  getWorkItemDetailsCacheKey,
  workItemDetailsCache
} from '@/components/github-item-dialog/load-item-details/work-item-details-cache'
import type { GitHubRepositoryIdentity } from '../../../shared/github/repositories/repository-identity'
import {
  matchesGitHubWorkItemTarget,
  type GitHubWorkItemTarget
} from '../../../shared/github/work-items/work-item-target'
import type { Repo } from '../../../shared/repository/repo-types'
import {
  getTaskSourceCacheScope,
  type TaskSourceContext
} from '../../../shared/work-items/task-source-context'
import { lookupGitHubWorkItemDetailsForSource } from '@/lib/work-items/github/github-work-item-source-lookup'

export async function readLinkedPullRequest(
  repo: Repo,
  sourceContext: TaskSourceContext,
  identity: GitHubRepositoryIdentity,
  number: number
) {
  const target: GitHubWorkItemTarget = { repository: identity, type: 'pr', number }
  const scopeArgs = { repoId: repo.id, repoPath: repo.path, sourceContext }
  const owner = resolveGitHubOperationScope(useAppStore.getState(), scopeArgs)
  const isCurrent = () =>
    resolveGitHubOperationScope(useAppStore.getState(), scopeArgs).scope === owner.scope
  const key = getWorkItemDetailsCacheKey({
    ...scopeArgs,
    issueSourcePreference: owner.issueSourcePreference,
    sourceCacheScope: `${getTaskSourceCacheScope(sourceContext)}::${owner.scope}`,
    type: target.type,
    number,
    ownerRepo: identity
  })
  ensureWorkItemDetailsFetch(
    key,
    () =>
      lookupGitHubWorkItemDetailsForSource({
        ...scopeArgs,
        type: 'pr',
        number,
        ownerRepo: identity,
        expectedGhAccount: sourceContext.localTaskAccount
          ? null
          : getGitHubOperationExpectedAccount(owner),
        accepts: isCurrent
      }),
    { target, isCurrent }
  )
  const entry = workItemDetailsCache.get(key)
  if (isCurrent() && entry?.details && matchesGitHubWorkItemTarget(entry.details.item, target)) {
    return { ...entry.details.item, repoId: repo.id }
  }
  const details = entry?.pending ? await entry.pending : entry?.details
  return isCurrent() &&
    details &&
    workItemDetailsCache.get(key)?.details === details &&
    matchesGitHubWorkItemTarget(details.item, target)
    ? { ...details.item, repoId: repo.id }
    : null
}
