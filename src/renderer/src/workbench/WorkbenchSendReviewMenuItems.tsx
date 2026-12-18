import { logWorkbenchError } from './error-feedback'
import React, { useEffect, useMemo, useState } from 'react'
import { ReviewSendMenuItem } from './pr-review-notifications/ReviewSendMenuItem'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import {
  getGitHubRuntimeRepoId,
  getGitHubSourceRuntimeTarget
} from '@/lib/work-items/github/github-source-runtime-context'
import { normalizeGitHubPRForBranchOutcome } from '../../../shared/github/pull-requests/refresh/pull-request-for-branch-outcome'
import type { PRRefreshOutcome } from '../../../shared/github/pull-requests/refresh/pull-request-refresh-types'
import type { PRInfo } from '../../../shared/github/pull-requests/pull-request-types'
import type { HostedReviewInfo } from '../../../shared/source-control/hosted-review/hosted-review-contracts'
import { useAppStore } from '@/store'
import { parseGitHubIssueOrPRLink } from '../../../shared/github/repositories/links'
import { lookupGitHubWorkItemByOwnerRepoForSource } from '@/lib/work-items/github/github-work-item-source-lookup'
import {
  createRepoRowExecutionHostLookup,
  resolveWorktreeExecutionHost
} from '../../../shared/execution-host/worktree-execution-host-resolution'
import { githubRepoIdentityKey } from '../../../shared/github/repositories/repository-identity-key'
import type { Repo } from '../../../shared/repository/repo-types'
import type { Worktree } from '../../../shared/worktree/types'
import {
  reviewRepoIdentity,
  type ReviewRepoIdentity
} from '../../../shared/workbench/pr-review-request'
import { requireSourceContext } from './task-reference-repo'
import { isWorkbenchShell } from './is-workbench-shell'
import { openReviewSendDialog } from './pr-review-notifications/send-dialog-store'
import { isCodeHubGitRemote } from '../../../shared/codehub'
import { worktreeActivationHostOpts } from './worktree-activation-host-opts'
import { resolveCodeHubReviewTarget } from './pr-review-notifications/codehub-review'
import { getWorktreeReviewCacheKeys } from '@/components/sidebar/workspace-card/review/worktree-card-pr-derivation'
import { isFreshHostedReview } from '@/store/slices/hosted-review/hosted-review-cache-state'
import type { AppState } from '@/store/types'
import { getReadonlyWorkspaceAttachments } from '../../../shared/workspace-attachments/workspace-attachments'
import {
  getWorkspaceReferenceRequest,
  matchWorkspaceReferenceReview,
  matchesWorkspaceReferenceUrl
} from '@/components/sidebar/workspace-card/review/workspace-reference-details'
import { isWorkspaceRepositoryAttachment } from '@/components/sidebar/workspace-card/metadata/worktree-attachment-editing'
import { canReadWorkspaceReferenceReview } from '@/components/sidebar/workspace-card/review/workspace-reference-review-source'

type ReviewTarget = {
  repo: ReviewRepoIdentity
  prNumber: number
  title: string
  sourceBranch: string
  targetBranch: string
}

type TargetState =
  | { status: 'checking' }
  | { status: 'ready'; target: ReviewTarget }
  | { status: 'blocked'; reason: string }

function reviewIdentityFromPrUrl(url: string): ReviewRepoIdentity {
  const link = parseGitHubIssueOrPRLink(url)
  if (!link || link.type !== 'pr' || !link.slug.host) {
    throw new Error('无法从 PR 链接确认评审仓库')
  }
  return { host: link.slug.host, path: `${link.slug.owner}/${link.slug.repo}` }
}

function cachedGitHubReviewTarget(
  worktree: Pick<Worktree, 'head' | 'linkedPR' | 'linkedWorkItem'>,
  branch: string,
  hosted: AppState['hostedReviewCache'][string] | undefined,
  github: AppState['prCache'][string] | undefined,
  exact: AppState['hostedReviewCache'][string] | undefined,
  matchesAttachment: (review: HostedReviewInfo | PRInfo) => boolean
): TargetState | 'conflict' | undefined {
  if (!branch) {
    return
  }
  const linked = worktree.linkedWorkItem
  const explicit = linked?.provider === 'github' && linked.type === 'pr' && linked.url
  const card = hosted && (!github || hosted.fetchedAt >= github.fetchedAt) ? hosted : github
  // Hover resolves attachments independently of the branch lookup. An unrelated
  // attachment must never choose the send target for an unlinked worktree.
  if (
    !explicit &&
    worktree.linkedPR != null &&
    [hosted, github].some(
      (entry) =>
        entry?.data &&
        entry.data.number !== worktree.linkedPR &&
        isFreshHostedReview<HostedReviewInfo | PRInfo>(entry)
    )
  ) {
    return 'conflict'
  }
  const useExact =
    exact?.data &&
    !exact.stale &&
    (explicit || worktree.linkedPR === exact.data.number) &&
    matchesAttachment(exact.data) &&
    (!card || exact.fetchedAt >= card.fetchedAt)
  const newest = useExact ? exact : card
  if ((!useExact && hosted?.stale) || !isFreshHostedReview<HostedReviewInfo | PRInfo>(newest)) {
    return
  }
  const review =
    !useExact &&
    hosted?.data &&
    github?.data &&
    hosted.fetchedAt === github.fetchedAt &&
    hosted.data.url === github.data.url &&
    hosted.data.state === github.data.state
      ? github.data
      : newest.data
  if (!review || ('provider' in review && review.provider !== 'github')) {
    return
  }
  const actual = parseGitHubIssueOrPRLink(review.url)
  if (actual?.type !== 'pr' || !actual.slug.host || actual.number !== review.number) {
    return
  }
  if (explicit) {
    const expected = parseGitHubIssueOrPRLink(explicit)
    if (
      expected?.type !== 'pr' ||
      expected.number !== linked.number ||
      expected.number !== actual.number ||
      githubRepoIdentityKey(expected.slug) !== githubRepoIdentityKey(actual.slug)
    ) {
      return
    }
  } else {
    const fromBranch =
      hosted?.branchLookupGitHubPRNumber === actual.number && hosted.data?.url === review.url
    const fromAttachment =
      worktree.linkedPR === actual.number &&
      review.headRefName === branch &&
      matchesAttachment(review)
    if (
      (!fromBranch && !fromAttachment) ||
      (worktree.linkedPR != null && worktree.linkedPR !== actual.number) ||
      !worktree.head ||
      (review.headSha !== worktree.head &&
        review.confirmedContainedHeadOid !== worktree.head &&
        (review !== github?.data || github?.fetchedHeadOid !== worktree.head)) ||
      (review.headRefName && review.headRefName !== branch)
    ) {
      return
    }
  }
  const terminal = review.state === 'merged' || review.state === 'closed'
  for (const entry of [hosted, github, exact]) {
    const other = entry?.data
    if (
      !other ||
      ('provider' in other && other.provider !== 'github') ||
      other.number !== actual.number
    ) {
      continue
    }
    const otherLink = parseGitHubIssueOrPRLink(other.url)
    if (
      otherLink?.type === 'pr' &&
      otherLink.number === actual.number &&
      githubRepoIdentityKey(otherLink.slug) === githubRepoIdentityKey(actual.slug) &&
      terminal !== (other.state === 'merged' || other.state === 'closed')
    ) {
      return 'conflict'
    }
  }
  if (terminal) {
    return { status: 'blocked', reason: review.state === 'merged' ? 'PR 已合入' : 'PR 已关闭' }
  }
  const sourceBranch = review.headRefName ?? (explicit ? undefined : branch)
  if (
    (review.state !== 'open' && review.state !== 'draft') ||
    !review.title ||
    !review.baseRefName ||
    !sourceBranch
  ) {
    return
  }
  return {
    status: 'ready',
    target: {
      repo: { host: actual.slug.host, path: `${actual.slug.owner}/${actual.slug.repo}` },
      prNumber: actual.number,
      title: review.title,
      sourceBranch,
      targetBranch: review.baseRefName
    }
  }
}

async function resolveReviewTarget(
  repo: Repo,
  worktree: Pick<Worktree, 'branch' | 'head' | 'linkedPR' | 'linkedWorkItem'>,
  refreshConflict: boolean
): Promise<TargetState> {
  const identity = reviewRepoIdentity(repo)
  if (!identity) {
    return { status: 'blocked', reason: '该工作树没有可识别的远端' }
  }
  const branch = worktree.branch.replace(/^refs\/heads\//, '')
  if (isCodeHubGitRemote(repo.gitRemoteIdentity)) {
    try {
      const target = await resolveCodeHubReviewTarget(repo, branch, worktree.linkedPR)
      return target
        ? { status: 'ready', target }
        : { status: 'blocked', reason: '分支没有关联的开放 MR' }
    } catch (error) {
      logWorkbenchError('无法确认关联 MR', error)
      return { status: 'blocked', reason: '无法确认关联 MR，请检查代码托管连接' }
    }
  }
  try {
    const sourceContext = requireSourceContext(repo, 'github')
    const linked = worktree.linkedWorkItem
    if (linked?.provider === 'github' && linked.type === 'pr' && linked.url) {
      const link = parseGitHubIssueOrPRLink(linked.url)
      if (!link || link.type !== 'pr' || link.number !== linked.number) {
        return { status: 'blocked', reason: '无法确认关联 PR 的仓库和编号' }
      }
      const item = await lookupGitHubWorkItemByOwnerRepoForSource({
        repoPath: repo.path,
        repoId: repo.id,
        sourceContext,
        ...link.slug,
        number: link.number,
        type: 'pr'
      })
      const actual = item && parseGitHubIssueOrPRLink(item.url)
      if (
        !item ||
        actual?.type !== 'pr' ||
        actual.number !== link.number ||
        githubRepoIdentityKey(actual.slug) !== githubRepoIdentityKey(link.slug)
      ) {
        return { status: 'blocked', reason: '无法读取已关联的 PR' }
      }
      if (item.state === 'merged' || item.state === 'closed') {
        return { status: 'blocked', reason: item.state === 'merged' ? 'PR 已合入' : 'PR 已关闭' }
      }
      return {
        status: 'ready',
        target: {
          repo: reviewIdentityFromPrUrl(item.url),
          prNumber: item.number,
          title: item.title,
          sourceBranch: item.branchName ?? branch,
          targetBranch: item.baseRefName ?? '未知'
        }
      }
    }
    const outcome = normalizeGitHubPRForBranchOutcome(
      await callRuntimeRpc<PRRefreshOutcome | PRInfo | null>(
        getGitHubSourceRuntimeTarget(sourceContext),
        'github.prForBranch',
        {
          repo: getGitHubRuntimeRepoId(sourceContext, repo.id),
          branch,
          fallbackPRNumber: null,
          ...(refreshConflict ? { userRefresh: true } : {}),
          acceptMergedFallbackPR: false,
          currentHeadOid: worktree.head
        },
        { timeoutMs: 30_000 }
      )
    )
    if (outcome.kind === 'upstream-error') {
      throw new Error(outcome.message)
    }
    const pr = outcome.kind === 'found' ? outcome.pr : null
    if (!pr) {
      return { status: 'blocked', reason: '分支没有关联的开放 PR' }
    }
    if (worktree.linkedPR && worktree.linkedPR !== pr.number) {
      return { status: 'blocked', reason: '分支的 PR 与工作树记录的编号不一致' }
    }
    if (pr.state === 'merged') {
      return { status: 'blocked', reason: 'PR 已合入' }
    }
    if (pr.state === 'closed') {
      return { status: 'blocked', reason: 'PR 已关闭' }
    }
    return {
      status: 'ready',
      target: {
        repo: reviewIdentityFromPrUrl(pr.url),
        prNumber: pr.number,
        title: pr.title,
        sourceBranch: pr.headRefName ?? branch,
        targetBranch: pr.baseRefName ?? '未知'
      }
    }
  } catch (error) {
    logWorkbenchError('无法确认关联 PR', error)
    return {
      status: 'blocked',
      reason: '无法确认关联 PR，请检查代码托管连接'
    }
  }
}

export function WorkbenchSendReviewMenuItems({
  worktree,
  disabled
}: {
  worktree: Worktree
  disabled: boolean
}): React.JSX.Element | null {
  const executionHostId = worktreeActivationHostOpts(worktree)?.executionHostId
  const repos = useAppStore((state) => state.repos)
  const repo = useMemo(() => {
    const owner = resolveWorktreeExecutionHost(createRepoRowExecutionHostLookup(repos), {
      repoId: worktree.repoId,
      hostId: executionHostId
    })
    return owner.kind === 'resolved' ? owner.owner : null
  }, [repos, worktree.repoId, executionHostId])
  const settings = useAppStore((state) => state.settings)
  const { branch, hostedReviewCacheKey, prCacheKey } = getWorktreeReviewCacheKeys(
    worktree,
    repo ?? undefined,
    settings
  )
  const hostedReview = useAppStore((state) => state.hostedReviewCache[hostedReviewCacheKey])
  const githubReview = useAppStore((state) => state.prCache[prCacheKey])
  const codeHub = isCodeHubGitRemote(repo?.gitRemoteIdentity)
  const worktreeBranch = worktree.branch
  const worktreeHead = worktree.head
  const linkedPR = worktree.linkedPR
  const linkedWorkItem = worktree.linkedWorkItem
  const cardReview =
    hostedReview && (!githubReview || hostedReview.fetchedAt >= githubReview.fetchedAt)
      ? hostedReview.data
      : githubReview?.data
  const reference = useMemo(() => {
    if (!repo || codeHub) {
      return
    }
    const linked =
      linkedWorkItem?.provider === 'github' && linkedWorkItem.type === 'pr' && linkedWorkItem.url
        ? linkedWorkItem
        : null
    const number = linked?.number ?? linkedPR ?? cardReview?.number
    const url = linked?.url ?? (cardReview?.number === number ? cardReview?.url : undefined)
    const candidates = getReadonlyWorkspaceAttachments(worktree).filter(
      (candidate) =>
        candidate.provider === 'github' &&
        candidate.type === 'pr' &&
        candidate.number === number &&
        (!url || matchesWorkspaceReferenceUrl(candidate, url))
    )
    if (candidates.length !== 1) {
      return
    }
    const request = getWorkspaceReferenceRequest(candidates[0], worktree, repo)
    return canReadWorkspaceReferenceReview(request, 'github') ? request : undefined
  }, [repo, codeHub, cardReview, worktree, linkedPR, linkedWorkItem])
  const exactReview = useAppStore((state) =>
    reference ? state.hostedReviewCache[reference.key] : undefined
  )
  const cachedTarget = useMemo(() => {
    if (!repo || !reviewRepoIdentity(repo) || codeHub) {
      return
    }
    const target = cachedGitHubReviewTarget(
      { head: worktreeHead, linkedPR, linkedWorkItem },
      branch,
      hostedReview,
      githubReview,
      exactReview,
      (review) =>
        !!reference &&
        matchWorkspaceReferenceReview(reference.item, { provider: 'github', ...review }) &&
        isWorkspaceRepositoryAttachment({ ...reference.item, url: review.url }, repo)
    )
    // A new observation during a conflict supersedes the previous confirmation.
    return target === 'conflict' ? { status: 'conflict' as const } : target
  }, [
    repo,
    codeHub,
    worktreeHead,
    linkedPR,
    linkedWorkItem,
    branch,
    hostedReview,
    githubReview,
    exactReview,
    reference
  ])
  const lookup = useMemo(
    () =>
      repo && (!cachedTarget || cachedTarget.status === 'conflict')
        ? {
            repo,
            tree: { branch: worktreeBranch, head: worktreeHead, linkedPR, linkedWorkItem },
            conflict: cachedTarget?.status === 'conflict'
          }
        : null,
    [repo, cachedTarget, worktreeBranch, worktreeHead, linkedPR, linkedWorkItem]
  )
  const [settled, setSettled] = useState<{ lookup: typeof lookup; result: TargetState } | null>(
    null
  )
  useEffect(() => {
    let cancelled = false
    if (!lookup) {
      return
    }
    resolveReviewTarget(lookup.repo, lookup.tree, lookup.conflict)
      .then((result) => {
        if (!cancelled) {
          setSettled({ lookup, result })
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          logWorkbenchError('无法读取关联评审', error)
          setSettled({
            lookup,
            result: {
              status: 'blocked',
              reason: '无法读取关联评审，请检查代码托管连接'
            }
          })
        }
      })
    return () => {
      cancelled = true
    }
  }, [lookup])

  if (!isWorkbenchShell() || worktree.isMainWorktree || worktree.isArchived) {
    return null
  }

  const displayedTarget: TargetState = !repo
    ? { status: 'blocked', reason: '本机没有接入该项目' }
    : cachedTarget && cachedTarget.status !== 'conflict'
      ? cachedTarget
      : settled && settled.lookup === lookup
        ? settled.result
        : { status: 'checking' }
  function sendReview(): void {
    if (displayedTarget.status !== 'ready') {
      return
    }
    openReviewSendDialog(displayedTarget.target)
  }

  return (
    <ReviewSendMenuItem
      disabled={disabled || displayedTarget.status !== 'ready'}
      reason={
        displayedTarget.status === 'checking'
          ? '正在确认关联 PR…'
          : displayedTarget.status === 'blocked'
            ? displayedTarget.reason
            : undefined
      }
      onSend={sendReview}
    />
  )
}
