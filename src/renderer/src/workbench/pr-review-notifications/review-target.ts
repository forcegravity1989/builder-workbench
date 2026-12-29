import { notifyWorkbenchError } from '../error-feedback'
import { getTaskPageRepoSourceContext } from '@/components/task-page/task-page-source-context'
import { parseGitHubIssueOrPRLink } from '../../../../shared/github/repositories/links'
import { githubRepoIdentityKey } from '../../../../shared/github/repositories/repository-identity-key'
import type { GitHubRepositoryIdentity as GitHubOwnerRepo } from '../../../../shared/github/repositories/repository-identity'
import type { TaskSourceContext } from '../../../../shared/work-items/task-source-context'
import { toast } from 'sonner'
import { useAppStore } from '@/store'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import {
  getGitHubRuntimeRepoId,
  getGitHubSourceRuntimeTarget
} from '@/lib/work-items/github/github-source-runtime-context'
import type { PRComment } from '../../../../shared/github/comments/comment-types'
import type {
  GitHubWorkItem,
  GitHubWorkItemDetails
} from '../../../../shared/github/work-items/work-item-types'
import {
  lookupGitHubWorkItemByOwnerRepoForSource,
  lookupGitHubWorkItemForSource
} from '@/lib/work-items/github/github-work-item-source-lookup'
import { GitHubWorkItemTargetError } from '../../../../shared/github/work-items/work-item-target'
import { isCodeHubHost, isCodeHubGitRemote } from '../../../../shared/codehub'
import { classifyCyclePr } from '../../../../shared/workbench/cycle-pr-review'
import { openCyclePrReview } from '../cycle-view-state'
import { openCodeHubReview, readCodeHubReviewTracking } from './codehub-review'
import {
  getRepoExecutionHostId,
  LOCAL_EXECUTION_HOST_ID
} from '../../../../shared/execution-host/execution-host'
import type { Repo } from '../../../../shared/repository/repo-types'
import {
  hasReviewProject,
  reviewRepoIdentity,
  reviewRepositoryKey,
  type ReviewRepoIdentity
} from '../../../../shared/workbench/pr-review-request'
import { gitHubIdentityForTaskReference, requireSourceContext } from '../task-reference-repo'
import { countUnresolvedReviewCommentsSince, type ReviewReadback } from './model'

const resolvedRepoAliases = new Map<string, ReviewRepoIdentity>()

export function rememberResolvedReviewRepoAlias(
  from: ReviewRepoIdentity,
  to: ReviewRepoIdentity
): void {
  const fromKey = reviewRepositoryKey(from)
  const toKey = reviewRepositoryKey(to)
  if (fromKey !== toKey) {
    resolvedRepoAliases.set(fromKey, to)
  }
}

export function clearResolvedReviewRepoAliases(): void {
  resolvedRepoAliases.clear()
}

export function canonicalReviewRepoIdentity(identity: ReviewRepoIdentity): ReviewRepoIdentity {
  return resolvedRepoAliases.get(reviewRepositoryKey(identity)) ?? identity
}

function findRegisteredReviewRepoDirect(
  identity: ReviewRepoIdentity,
  repos: readonly Repo[]
): Repo | null {
  const key = `${identity.host}/${identity.path}`.toLowerCase()
  const matches = repos.filter((repo) => {
    if (!repo.path) {
      return false
    }
    if (isCodeHubGitRemote(repo.gitRemoteIdentity)) {
      return hasReviewProject([repo], identity)
    }
    const candidate = gitHubIdentityForTaskReference(repo, key)
    return candidate
      ? `${candidate.host ?? 'github.com'}/${candidate.owner}/${candidate.repo}`.toLowerCase() ===
          key
      : hasReviewProject([repo], identity)
  })
  return (
    matches.find((repo) => getRepoExecutionHostId(repo) === LOCAL_EXECUTION_HOST_ID) ??
    matches[0] ??
    null
  )
}

export function findRegisteredReviewRepo(
  identity: ReviewRepoIdentity,
  repos: readonly Repo[] = useAppStore.getState().repos
): Repo | null {
  const direct = findRegisteredReviewRepoDirect(identity, repos)
  if (direct) {
    return direct
  }
  const alias = resolvedRepoAliases.get(reviewRepositoryKey(identity))
  return alias ? findRegisteredReviewRepoDirect(alias, repos) : null
}

function reviewRepoIdentitySignature(repo: Repo): string {
  const remote = repo.gitRemoteIdentity
  const upstream = repo.upstream
  return [
    repo.id,
    repo.path,
    remote?.canonicalKey ?? '',
    remote?.originUrl ?? '',
    remote?.remoteUrl ?? '',
    upstream ? `${upstream.host ?? 'github.com'}/${upstream.owner}/${upstream.repo}` : ''
  ].join('\0')
}

function haveReviewRepoIdentitiesChanged(
  previousRepos: readonly Repo[],
  nextRepos: readonly Repo[]
): boolean {
  if (previousRepos.length !== nextRepos.length) {
    return true
  }
  const previousById = new Map(
    previousRepos.map((repo) => [repo.id, reviewRepoIdentitySignature(repo)])
  )
  for (const repo of nextRepos) {
    if (previousById.get(repo.id) !== reviewRepoIdentitySignature(repo)) {
      return true
    }
  }
  return false
}

export function shouldRetryReviewNoteOnReposChange(
  note: { repo: ReviewRepoIdentity; readbackError: string | null },
  previousRepos: readonly Repo[],
  nextRepos: readonly Repo[]
): boolean {
  const becameAvailable =
    !findRegisteredReviewRepo(note.repo, previousRepos) &&
    Boolean(findRegisteredReviewRepo(note.repo, nextRepos))
  if (becameAvailable) {
    return true
  }
  return Boolean(note.readbackError) && haveReviewRepoIdentitiesChanged(previousRepos, nextRepos)
}

function findSameHostGitHubRepo(host: string, repos: readonly Repo[]): Repo | null {
  const wantedHost = host.trim().toLowerCase() || 'github.com'
  const matches = repos.filter((repo) => {
    if (!repo.path || isCodeHubGitRemote(repo.gitRemoteIdentity)) {
      return false
    }
    const repoId = reviewRepoIdentity(repo)
    return repoId !== null && repoId.host.toLowerCase() === wantedHost
  })
  return (
    matches.find((repo) => getRepoExecutionHostId(repo) === LOCAL_EXECUTION_HOST_ID) ??
    matches[0] ??
    null
  )
}

async function resolveCanonicalGitHubIdentity(
  repo: Repo,
  identity: ReviewRepoIdentity,
  sourceContext: TaskSourceContext
): Promise<ReviewRepoIdentity | null> {
  const prRepo = notificationGitHubRepo(identity)
  try {
    const result = await callRuntimeRpc<{ canonical: ReviewRepoIdentity | null }>(
      getGitHubSourceRuntimeTarget(sourceContext),
      'workbench.review.resolveRepo',
      {
        repo: getGitHubRuntimeRepoId(sourceContext, repo.id),
        owner: prRepo.owner,
        ownerRepo: prRepo.repo,
        host: prRepo.host
      },
      { timeoutMs: 15_000 }
    )
    if (
      result.canonical &&
      reviewRepositoryKey(result.canonical) !== reviewRepositoryKey(identity)
    ) {
      rememberResolvedReviewRepoAlias(identity, result.canonical)
      return result.canonical
    }
    return result.canonical
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (/unknown\s+method|method\s+not\s+found/i.test(message)) {
      return null
    }
    throw error
  }
}

export async function resolveRegisteredReviewTarget(
  identity: ReviewRepoIdentity,
  repos: readonly Repo[] = useAppStore.getState().repos
): Promise<{ repo: Repo; identity: ReviewRepoIdentity }> {
  const direct = findRegisteredReviewRepo(identity, repos)
  if (direct) {
    return { repo: direct, identity: canonicalReviewRepoIdentity(identity) }
  }
  if (!isCodeHubHost(identity.host)) {
    const probeRepo = findSameHostGitHubRepo(identity.host, repos)
    if (probeRepo) {
      const sourceContext = requireSourceContext(probeRepo, 'github')
      const canonical = await resolveCanonicalGitHubIdentity(probeRepo, identity, sourceContext)
      if (canonical) {
        const matched = findRegisteredReviewRepoDirect(canonical, repos)
        if (matched) {
          return { repo: matched, identity: canonical }
        }
        throw new Error(`项目 ${canonical.path} 未接入工作台`)
      }
    }
  }
  throw new Error('暂时无法访问该项目（未在工作台接入或仓库已改名）')
}

/** 只接受完整的检视线程读回；失败由通知显示为未知。 */
export async function readReviewTracking(
  repo: Repo,
  identity: ReviewRepoIdentity,
  prNumber: number,
  roundStartedAt: string
): Promise<ReviewReadback> {
  if (isCodeHubGitRemote(repo.gitRemoteIdentity)) {
    return readCodeHubReviewTracking(repo, prNumber, roundStartedAt)
  }
  const sourceContext = requireSourceContext(repo, 'github')
  const prRepo = notificationGitHubRepo(identity)
  const { item, resolvedPrRepo } = await lookupNotifiedGitHubPr(
    repo,
    prRepo,
    prNumber,
    sourceContext
  )
  const checkedAt = new Date().toISOString()
  const result = await callRuntimeRpc<{ complete: boolean; comments: PRComment[] }>(
    getGitHubSourceRuntimeTarget(sourceContext),
    'workbench.review.comments',
    {
      repo: getGitHubRuntimeRepoId(sourceContext, repo.id),
      prNumber,
      prRepo: resolvedPrRepo,
      noCache: true
    },
    { timeoutMs: 30_000 }
  )
  if (!result.complete) {
    throw new Error('此主机无法确认检视线程完整性')
  }
  const openCommentCount = countUnresolvedReviewCommentsSince(result.comments, roundStartedAt)
  if (openCommentCount === null) {
    throw new Error('检视线程数据不完整，意见数未知')
  }
  return {
    merged: item.state === 'merged' || Boolean(item.mergedAt),
    openCommentCount,
    prState: item.state,
    // Why: ProviderCheckSummary 用 none 表示「没有 checks」，与没读到一样不显示徽标。
    checksState:
      item.checksSummary?.state && item.checksSummary.state !== 'none'
        ? item.checksSummary.state
        : null,
    checkedAt
  }
}

function notificationGitHubRepo(identity: ReviewRepoIdentity): GitHubOwnerRepo {
  const [owner, repo, ...extra] = identity.path.split('/')
  if (!owner || !repo || extra.length) {
    throw new Error('无法识别评审请求中的 GitHub 仓库')
  }
  return { host: identity.host, owner, repo }
}

async function lookupNotifiedGitHubPr(
  repo: Repo,
  prRepo: GitHubOwnerRepo,
  prNumber: number,
  sourceContext: TaskSourceContext
): Promise<{ item: GitHubWorkItem; resolvedPrRepo: GitHubOwnerRepo }> {
  let item: GitHubWorkItem | null = null
  let expectedRepo = prRepo
  try {
    item = await lookupGitHubWorkItemByOwnerRepoForSource({
      repoPath: repo.path,
      repoId: repo.id,
      sourceContext,
      ...prRepo,
      number: prNumber,
      type: 'pr'
    })
  } catch (error) {
    if (!(error instanceof GitHubWorkItemTargetError)) {
      throw error
    }
    const canonical = await resolveCanonicalGitHubIdentity(
      repo,
      { host: prRepo.host ?? 'github.com', path: `${prRepo.owner}/${prRepo.repo}` },
      sourceContext
    )
    if (!canonical) {
      throw error
    }
    expectedRepo = notificationGitHubRepo(canonical)
    item = await lookupGitHubWorkItemForSource({
      repoPath: repo.path,
      repoId: repo.id,
      sourceContext,
      number: prNumber,
      type: 'pr'
    })
  }
  const actual = item && parseGitHubIssueOrPRLink(item.url)
  if (
    !item ||
    actual?.type !== 'pr' ||
    actual.number !== prNumber ||
    githubRepoIdentityKey(actual.slug) !== githubRepoIdentityKey(expectedRepo)
  ) {
    throw new Error(`GitHub 未返回通知指定的 PR #${prNumber}`)
  }
  return { item, resolvedPrRepo: expectedRepo }
}

export function openRawGitHubPrInTaskPage(args: {
  repo: Repo
  workItem: GitHubWorkItem
  sourceContext: TaskSourceContext
}): void {
  useAppStore.getState().openTaskPage(
    {
      taskSource: 'github',
      preselectedRepoId: args.repo.id,
      openGitHubWorkItem: args.workItem,
      openGitHubSourceContext: args.sourceContext
    },
    { recordTasksInteraction: false, returnToPreviousView: true }
  )
}

async function fetchGitHubPrDetails(args: {
  repo: Repo
  prRepo: GitHubOwnerRepo
  prNumber: number
  sourceContext: TaskSourceContext
}): Promise<GitHubWorkItemDetails | null> {
  const target = getGitHubSourceRuntimeTarget(args.sourceContext)
  const runtimeRepoId = getGitHubRuntimeRepoId(args.sourceContext, args.repo.id)
  if (target.kind === 'environment') {
    return callRuntimeRpc<GitHubWorkItemDetails | null>(
      target,
      'github.workItemDetails',
      {
        repo: runtimeRepoId,
        number: args.prNumber,
        type: 'pr',
        ownerRepo: args.prRepo
      },
      { timeoutMs: 30_000 }
    )
  }
  return window.api.gh.workItemDetails({
    repoPath: args.repo.path,
    repoId: args.repo.id,
    sourceContext: args.sourceContext,
    number: args.prNumber,
    type: 'pr',
    ownerRepo: args.prRepo
  })
}

export type OpenReviewResult = { ok: true } | { ok: false; error: string }

export async function openReviewPr(
  identity: ReviewRepoIdentity,
  prNumber: number
): Promise<OpenReviewResult> {
  let repo: Repo
  let targetIdentity: ReviewRepoIdentity
  try {
    const resolved = await resolveRegisteredReviewTarget(identity)
    repo = resolved.repo
    targetIdentity = resolved.identity
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : `暂时无法访问项目 ${identity.path}，请检查项目接入或主机连接`
    toast.error(message)
    return { ok: false, error: message }
  }
  try {
    if (isCodeHubGitRemote(repo.gitRemoteIdentity)) {
      await openCodeHubReview(repo, targetIdentity, prNumber)
      return { ok: true }
    }
    const source = getTaskPageRepoSourceContext(repo, 'github')
    if (!source) {
      throw new Error('无法解析 GitHub 任务来源上下文')
    }
    const prRepo = notificationGitHubRepo(targetIdentity)
    const initialSourceContext = {
      ...source,
      taskRemoteCandidates: undefined,
      providerIdentity: { provider: 'github' as const, ...prRepo }
    }
    const { item, resolvedPrRepo } = await lookupNotifiedGitHubPr(
      repo,
      prRepo,
      prNumber,
      initialSourceContext
    )
    const sourceContext =
      githubRepoIdentityKey(resolvedPrRepo) === githubRepoIdentityKey(prRepo)
        ? initialSourceContext
        : {
            ...source,
            taskRemoteCandidates: undefined,
            providerIdentity: { provider: 'github' as const, ...resolvedPrRepo }
          }
    const details = await fetchGitHubPrDetails({
      repo,
      prRepo: resolvedPrRepo,
      prNumber,
      sourceContext
    }).catch(() => null)
    const cycleTarget = classifyCyclePr({
      headRefName: details?.item.branchName ?? item.branchName,
      files: details?.files?.map((file) => ({
        path: file.path,
        oldPath: file.oldPath,
        status: file.status
      }))
    })
    if (cycleTarget) {
      openCyclePrReview({
        provider: 'github',
        target: cycleTarget,
        repo,
        identity: targetIdentity,
        prNumber,
        workItem: { ...(details?.item ?? item), repoId: repo.id },
        sourceContext,
        prRepo: resolvedPrRepo,
        initialDetails: details
      })
      useAppStore.getState().openArtifactsPage()
      return { ok: true }
    }
    openRawGitHubPrInTaskPage({ repo, workItem: item, sourceContext })
    return { ok: true }
  } catch (error) {
    notifyWorkbenchError('无法打开评审', error, '检查项目和主机连接后重试。')
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
}
