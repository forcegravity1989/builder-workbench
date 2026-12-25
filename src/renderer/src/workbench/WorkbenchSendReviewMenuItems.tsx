import { logWorkbenchError } from './error-feedback'
import React, { useEffect, useMemo, useState } from 'react'
import { ReviewSendMenuItem } from './pr-review-notifications/ReviewSendMenuItem'
import { useAppStore } from '@/store'
import { parseGitHubIssueOrPRLink } from '../../../shared/github/repositories/links'
import {
  createRepoRowExecutionHostLookup,
  resolveWorktreeExecutionHost
} from '../../../shared/execution-host/worktree-execution-host-resolution'
import type { Repo } from '../../../shared/repository/repo-types'
import type { Worktree } from '../../../shared/worktree/types'
import {
  reviewRepoIdentity,
  type ReviewRepoIdentity
} from '../../../shared/workbench/pr-review-request'
import { isWorkbenchShell } from './is-workbench-shell'
import { openReviewSendDialog } from './pr-review-notifications/send-dialog-store'
import { isCodeHubGitRemote } from '../../../shared/codehub'
import { worktreeActivationHostOpts } from './worktree-activation-host-opts'
import { resolveCodeHubReviewTarget } from './pr-review-notifications/codehub-review'
import {
  getWorktreeCardReviewCacheKeys,
  resolveWorktreeCardReview
} from '@/components/sidebar/workspace-card/review/worktree-card-review-resolution'
import type { WorktreeCardPrDisplay } from '@/components/sidebar/workspace-card/review/worktree-card-pr-display'
import { useWorkspaceReferenceDetails } from '@/components/sidebar/workspace-card/review/use-workspace-reference-details'
import { matchWorkspaceReferenceReview } from '@/components/sidebar/workspace-card/review/workspace-reference-details'
import { getWorkspaceLinkedItemRows } from '@/components/sidebar/workspace-card/review/workspace-hover-attachments'

type ReviewTarget = {
  repo: ReviewRepoIdentity
  prNumber: number
  title: string
  sourceBranch: string
  targetBranch: string
}

type TargetState = { status: 'ready'; target: ReviewTarget } | { status: 'blocked'; reason: string }

type MenuProps = { worktree: Worktree; repo: Repo; disabled: boolean }

function githubTarget(review: WorktreeCardPrDisplay | undefined, branch: string): TargetState {
  if (!review) {
    return { status: 'blocked', reason: '工作树未关联 PR' }
  }
  if (review.state === 'merged' || review.state === 'closed') {
    return { status: 'blocked', reason: review.state === 'merged' ? 'PR 已合入' : 'PR 已关闭' }
  }
  if (review.state !== 'open' && review.state !== 'draft') {
    return { status: 'blocked', reason: 'PR 状态未知' }
  }
  const link = review.url && parseGitHubIssueOrPRLink(review.url)
  if (!link || link.type !== 'pr' || !link.slug.host || link.number !== review.number) {
    return { status: 'blocked', reason: '无法确认关联 PR 的仓库和编号' }
  }
  return {
    status: 'ready',
    target: {
      repo: { host: link.slug.host, path: `${link.slug.owner}/${link.slug.repo}` },
      prNumber: link.number,
      title: review.title || `PR #${link.number}`,
      sourceBranch: ('headRefName' in review && review.headRefName) || branch || '未知',
      targetBranch: ('baseRefName' in review && review.baseRefName) || '未知'
    }
  }
}

function GitHubMenuItem({ worktree, repo, disabled }: MenuProps): React.JSX.Element {
  const settings = useAppStore((state) => state.settings)
  const { branch, hostedReviewCacheKey, prCacheKey } = getWorktreeCardReviewCacheKeys(
    worktree,
    repo,
    settings
  )
  const hosted = useAppStore((state) =>
    hostedReviewCacheKey ? state.hostedReviewCache[hostedReviewCacheKey] : undefined
  )
  const github = useAppStore((state) => (prCacheKey ? state.prCache[prCacheKey] : undefined))
  const { prDisplay } = resolveWorktreeCardReview(worktree, hosted, github)
  // Read the hover card's existing details without starting a hover refresh.
  const details = useWorkspaceReferenceDetails(worktree, repo, prDisplay, false)
  const card = prDisplay?.provider === 'github' ? prDisplay : undefined
  // Let Orca resolve the hover rows. An older attachment may still be saved after switching PRs.
  const rows = getWorkspaceLinkedItemRows(worktree, { review: prDisplay }, details).filter(
    ({ item }) =>
      item.provider === 'github' &&
      item.type === 'pr' &&
      item.number === card?.number &&
      (!card?.url || matchWorkspaceReferenceReview(item, card))
  )
  const review = rows.length === 1 ? rows[0].live : null
  const result = githubTarget(review ?? card, branch)
  return <SendItem disabled={disabled} result={result} />
}

function CodeHubMenuItem({ worktree, repo, disabled }: MenuProps): React.JSX.Element {
  const { branch, linkedPR } = worktree
  const lookup = useMemo(() => ({ repo, branch, linkedPR }), [repo, branch, linkedPR])
  const [settled, setSettled] = useState<{ lookup: typeof lookup; result: TargetState } | null>(
    null
  )
  useEffect(() => {
    let cancelled = false
    resolveCodeHubReviewTarget(
      lookup.repo,
      lookup.branch.replace(/^refs\/heads\//, ''),
      lookup.linkedPR
    )
      .then((target) => {
        if (!cancelled) {
          setSettled({
            lookup,
            result: target
              ? { status: 'ready', target }
              : { status: 'blocked', reason: '分支没有关联的开放 MR' }
          })
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          logWorkbenchError('无法确认关联 MR', error)
          setSettled({
            lookup,
            result: { status: 'blocked', reason: '无法确认关联 MR，请检查代码托管连接' }
          })
        }
      })
    return () => {
      cancelled = true
    }
  }, [lookup])
  return (
    <SendItem
      disabled={disabled}
      result={
        settled?.lookup === lookup
          ? settled.result
          : { status: 'blocked', reason: '正在确认关联 MR…' }
      }
    />
  )
}

function SendItem({
  disabled,
  result
}: {
  disabled: boolean
  result: TargetState
}): React.JSX.Element {
  return (
    <ReviewSendMenuItem
      disabled={disabled || result.status !== 'ready'}
      reason={result.status === 'blocked' ? result.reason : undefined}
      onSend={() => {
        if (result.status === 'ready') {
          openReviewSendDialog(result.target)
        }
      }}
    />
  )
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

  if (!isWorkbenchShell() || worktree.isMainWorktree || worktree.isArchived) {
    return null
  }
  if (!repo || !reviewRepoIdentity(repo)) {
    return (
      <SendItem
        disabled
        result={{
          status: 'blocked',
          reason: repo ? '该工作树没有可识别的远端' : '本机没有接入该项目'
        }}
      />
    )
  }
  const Item = isCodeHubGitRemote(repo.gitRemoteIdentity) ? CodeHubMenuItem : GitHubMenuItem
  return <Item worktree={worktree} repo={repo} disabled={disabled} />
}
