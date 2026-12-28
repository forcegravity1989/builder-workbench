import { countUnresolvedCodeHubThreadsSince } from '../../../../shared/workbench/review-thread-counts'
import { createCodeHubApi, createTaskPageCodeHubApi } from '@/lib/codehub-api'
import { prefillCodehubDetailCache } from '@/components/task-page/codehub/codehub-detail-cache'
import { useAppStore } from '@/store'
import type { Repo } from '../../../../shared/repository/repo-types'
import {
  normalizeCodeHubMrState,
  type CodeHubMrNormalizedState,
  type CodeHubTaskDetail,
  type CodeHubTaskItem
} from '../../../../shared/codehub-tasks'
import type { TaskSourceContext } from '../../../../shared/work-items/task-source-context'
import { summarizeProviderChecks } from '../../../../shared/source-control/checks/provider-check-summary'
import {
  reviewRepoIdentity,
  type ReviewRepoIdentity,
  type ReviewSendInput
} from '../../../../shared/workbench/pr-review-request'
import { classifyCyclePr } from '../../../../shared/workbench/cycle-pr-review'
import { openCyclePrReview } from '../cycle-view-state'
import { requireSourceContext } from '../task-reference-repo'
import { codeHubTaskItemFromDetail } from '../codehub-task-item'
import type { ReviewReadback, ReviewPrState } from './model'

export function parseCodeHubMrState(
  detail: Pick<CodeHubTaskDetail, 'state'>
): CodeHubMrNormalizedState {
  const state = normalizeCodeHubMrState(detail.state)
  if (state) {
    return state
  }
  const raw = detail.state.trim()
  throw new Error(
    raw && raw.toLowerCase() !== 'unknown'
      ? `CodeHub 未返回可确认的 MR 状态（${raw}）`
      : 'CodeHub 未返回可确认的 MR 状态'
  )
}

export async function resolveCodeHubReviewTarget(
  repo: Repo,
  branch: string,
  linkedMR?: number | null
): Promise<ReviewSendInput | null> {
  const identity = reviewRepoIdentity(repo)
  if (!identity) {
    throw new Error('无法识别项目远端')
  }
  const api = createCodeHubApi(requireSourceContext(repo, 'codehub'))
  const args = { repoPath: repo.path, repoId: repo.id }
  const number = linkedMR ?? (await api.mrForBranch({ ...args, sourceBranch: branch }))?.number
  if (!number) {
    return null
  }
  const detail = await api.viewTask({ ...args, kind: 'mr', iid: number })
  const state = parseCodeHubMrState(detail)
  if (state === 'locked') {
    throw new Error('MR 正在合入中')
  }
  if (state !== 'open' && state !== 'draft') {
    throw new Error(state === 'merged' ? 'MR 已合入' : 'MR 已关闭')
  }
  if (detail.sourceBranch !== branch || !detail.targetBranch) {
    throw new Error('关联 MR 的来源或目标分支无法确认')
  }
  return {
    repo: identity,
    prNumber: number,
    title: detail.title,
    sourceBranch: detail.sourceBranch,
    targetBranch: detail.targetBranch
  }
}

export async function readCodeHubReviewTracking(
  repo: Repo,
  number: number,
  since: string
): Promise<ReviewReadback> {
  const api = createCodeHubApi(requireSourceContext(repo, 'codehub'))
  const args = { repoPath: repo.path, repoId: repo.id, kind: 'mr' as const, iid: number }
  const [detail, comments, checks] = await Promise.all([
    api.viewTask(args),
    api.listComments({ ...args, requireCompleteThreads: true }),
    api.mrChecks(args)
  ])
  const openCommentCount = countUnresolvedCodeHubThreadsSince(comments, since)
  if (openCommentCount === null) {
    throw new Error('CodeHub 检视线程数据不完整，意见数未知')
  }
  const parsedState = parseCodeHubMrState(detail)
  const state: ReviewPrState = parsedState === 'locked' ? 'open' : parsedState
  const summary = summarizeProviderChecks(checks)
  return {
    merged: state === 'merged',
    prState: state,
    openCommentCount,
    checksState: summary.state === 'none' ? null : summary.state,
    checkedAt: new Date().toISOString()
  }
}

export function openRawCodeHubMrInTaskPage(args: {
  repo: Repo
  taskItem: CodeHubTaskItem
  sourceContext: TaskSourceContext
  detail?: CodeHubTaskDetail | null
}): void {
  if (args.detail) {
    prefillCodehubDetailCache(
      {
        repoId: args.repo.id,
        kind: 'mr',
        iid: args.taskItem.iid,
        sourceContext: args.sourceContext
      },
      args.detail
    )
  }
  useAppStore.getState().openTaskPage(
    {
      taskSource: 'codehub',
      preselectedRepoId: args.repo.id,
      openCodeHubTask: args.taskItem,
      openCodeHubSourceContext: args.sourceContext
    },
    { recordTasksInteraction: false, returnToPreviousView: true }
  )
}

export async function openCodeHubReview(
  repo: Repo,
  identity: ReviewRepoIdentity,
  number: number
): Promise<void> {
  const sourceContext = requireSourceContext(repo, 'codehub')
  const api = createTaskPageCodeHubApi(sourceContext)
  const [detail, changes] = await Promise.all([
    api.viewTask({
      repoPath: repo.path,
      repoId: repo.id,
      kind: 'mr',
      iid: number
    }),
    api
      .mrChanges({
        repoPath: repo.path,
        repoId: repo.id,
        iid: number
      })
      .catch(() => null)
  ])
  parseCodeHubMrState(detail)
  const item = codeHubTaskItemFromDetail({ repo, kind: 'mr', detail })
  const cycleTarget = classifyCyclePr({
    headRefName: detail.sourceBranch,
    files: changes?.map((change) => ({
      path: change.path,
      oldPath: change.oldPath,
      status: change.status
    }))
  })
  if (cycleTarget) {
    openCyclePrReview({
      provider: 'codehub',
      target: cycleTarget,
      repo,
      identity,
      prNumber: number,
      taskItem: item,
      sourceContext,
      initialDetail: detail
    })
    useAppStore.getState().openArtifactsPage()
    return
  }
  openRawCodeHubMrInTaskPage({ repo, taskItem: item, sourceContext, detail })
}
