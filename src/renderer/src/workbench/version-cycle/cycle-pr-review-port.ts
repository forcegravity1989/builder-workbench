import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import {
  getGitHubRuntimeRepoId,
  getGitHubSourceRuntimeTarget
} from '@/lib/work-items/github/github-source-runtime-context'
import { createTaskPageCodeHubApi } from '@/lib/codehub-api'
import { resolveGitHubPRMergeMethods } from '../../../../shared/github/pull-requests/merge/pull-request-merge-methods'
import type {
  GitHubPRFile,
  GitHubPRFileContents,
  GitHubPRMergeMethod
} from '../../../../shared/github/pull-requests/pull-request-types'
import type { GitHubWorkItemDetails } from '../../../../shared/github/work-items/work-item-types'
import type { ReviewVerdictEvent } from '../../../../shared/workbench/cycle-pr-review'
import {
  parseAndDiffAcceptancePr,
  parseAndDiffPlanningPr,
  type AcceptanceMaterialDiff,
  type PlanningMaterialDiff
} from '../../../../shared/workbench/cycle-material-diff'
import {
  PlanningMaterialSchema,
  type PlanningMaterial
} from '../../../../shared/workbench/version-material'
import type { CyclePrReviewSession } from '../cycle-view-state'

export type CyclePrCommentItem = {
  id: string
  author: string
  body: string
  createdAt: string
  url?: string
  isReviewThread?: boolean
}

export type CyclePrMeta = {
  title: string
  state: 'open' | 'closed' | 'merged' | 'draft'
  author: string
  sourceBranch: string
  targetBranch: string
  url: string
  headSha?: string | null
  baseSha?: string | null
  mergeMethods: GitHubPRMergeMethod[]
  defaultMergeMethod: GitHubPRMergeMethod
  canSubmitVerdict: boolean
}

export type LoadedCyclePrReview = {
  meta: CyclePrMeta
  diff: PlanningMaterialDiff | AcceptanceMaterialDiff
  companionPlan: PlanningMaterial | null
  comments: CyclePrCommentItem[]
}

function normalizeGitHubFileStatus(status: string | undefined): GitHubPRFile['status'] {
  if (
    status === 'added' ||
    status === 'modified' ||
    status === 'removed' ||
    status === 'renamed' ||
    status === 'copied' ||
    status === 'changed'
  ) {
    return status
  }
  return 'modified'
}

/** Reconstruct base/head text from a unified diff patch when full file fetch is unavailable (CodeHub). */
function reconstructFromUnifiedDiff(
  diff: string,
  newFile: boolean,
  deletedFile: boolean
): { base: string | null; head: string | null } {
  const baseLines: string[] = []
  const headLines: string[] = []
  let inHunk = false
  for (const line of diff.split(/\r?\n/)) {
    if (line.startsWith('@@')) {
      inHunk = true
      continue
    }
    if (!inHunk || line.startsWith('\\ No newline')) {
      continue
    }
    if (line.startsWith('+')) {
      headLines.push(line.slice(1))
    } else if (line.startsWith('-')) {
      baseLines.push(line.slice(1))
    } else if (line.startsWith(' ')) {
      baseLines.push(line.slice(1))
      headLines.push(line.slice(1))
    }
  }
  return {
    base: newFile ? null : baseLines.join('\n'),
    head: deletedFile ? null : headLines.join('\n')
  }
}

export function initialMetaFromSession(session: CyclePrReviewSession): CyclePrMeta {
  if (session.provider === 'github') {
    const methods = resolveGitHubPRMergeMethods(session.workItem.mergeMethodSettings)
    return {
      title: session.workItem.title,
      state: session.workItem.state,
      author: session.workItem.author ?? '',
      sourceBranch: session.workItem.branchName ?? '',
      targetBranch: session.workItem.baseRefName ?? 'main',
      url: session.workItem.url,
      headSha: session.initialDetails?.headSha ?? session.workItem.headSha ?? null,
      baseSha: session.initialDetails?.baseSha ?? null,
      mergeMethods: methods.methods,
      defaultMergeMethod: methods.defaultMethod,
      canSubmitVerdict: true
    }
  }
  const rawState = session.initialDetail?.state ?? session.taskItem.state
  const state =
    rawState === 'merged'
      ? 'merged'
      : rawState === 'closed'
        ? 'closed'
        : rawState === 'draft'
          ? 'draft'
          : 'open'
  return {
    title: session.initialDetail?.title ?? session.taskItem.title,
    state,
    author: session.initialDetail?.author ?? session.taskItem.author ?? '',
    sourceBranch: session.initialDetail?.sourceBranch ?? session.taskItem.sourceBranch ?? '',
    targetBranch: session.initialDetail?.targetBranch ?? session.taskItem.targetBranch ?? 'main',
    url: session.initialDetail?.url ?? session.taskItem.url ?? '',
    mergeMethods: ['merge'],
    defaultMergeMethod: 'merge',
    canSubmitVerdict: false
  }
}

export async function loadCyclePrReview(
  session: CyclePrReviewSession,
  isRefresh: boolean
): Promise<LoadedCyclePrReview> {
  if (session.provider === 'github') {
    const target = getGitHubSourceRuntimeTarget(session.sourceContext)
    const runtimeRepoId = getGitHubRuntimeRepoId(session.sourceContext, session.repo.id)
    const fetchDetails = async (): Promise<GitHubWorkItemDetails | null> =>
      target.kind === 'environment'
        ? callRuntimeRpc<GitHubWorkItemDetails | null>(
            target,
            'github.workItemDetails',
            {
              repo: runtimeRepoId,
              number: session.prNumber,
              type: 'pr',
              ownerRepo: session.prRepo
            },
            { timeoutMs: 30_000 }
          )
        : window.api.gh.workItemDetails({
            repoPath: session.repo.path,
            repoId: session.repo.id,
            sourceContext: session.sourceContext,
            number: session.prNumber,
            type: 'pr',
            ownerRepo: session.prRepo
          })

    const details =
      !isRefresh && session.initialDetails ? session.initialDetails : await fetchDetails()
    if (!details) {
      throw new Error(`无法读取 PR #${session.prNumber} 的详情`)
    }
    const headSha = details.headSha ?? details.item.headSha
    const baseSha = details.baseSha
    if (!headSha || !baseSha) {
      throw new Error('PR 缺少基线或分支提交哈希，无法读取结构化内容')
    }
    const matchedFile = details.files?.find((file) => file.path === session.target.filePath)
    const fileStatus = normalizeGitHubFileStatus(matchedFile?.status ?? session.target.fileStatus)

    const fetchFileContents = (
      path: string,
      status: GitHubPRFile['status'],
      oldPath?: string
    ): Promise<GitHubPRFileContents> =>
      target.kind === 'environment'
        ? callRuntimeRpc<GitHubPRFileContents>(
            target,
            'github.prFileContents',
            {
              repo: runtimeRepoId,
              prNumber: session.prNumber,
              prRepo: session.prRepo,
              path,
              oldPath,
              status,
              headSha,
              baseSha
            },
            { timeoutMs: 30_000 }
          )
        : window.api.gh.prFileContents({
            repoPath: session.repo.path,
            repoId: session.repo.id,
            sourceContext: session.sourceContext,
            prNumber: session.prNumber,
            prRepo: session.prRepo,
            path,
            oldPath,
            status,
            headSha,
            baseSha
          })

    const contents = await fetchFileContents(
      session.target.filePath,
      fileStatus,
      matchedFile?.oldPath ?? session.target.oldPath
    )

    let companionPlan: PlanningMaterial | null = null
    if (session.target.workflow === 'acceptance') {
      const planPath = `.bw/planning/${session.target.version}/data.json`
      const planContents = await fetchFileContents(planPath, 'modified').catch(() => null)
      const rawPlan = planContents?.modified || planContents?.original
      if (rawPlan) {
        try {
          const parsed = PlanningMaterialSchema.safeParse(JSON.parse(rawPlan))
          if (parsed.success) {
            companionPlan = parsed.data
          }
        } catch {
          // Companion plan is optional visual enrichment.
        }
      }
    }

    const baseJson = fileStatus === 'added' ? null : contents.original || null
    const headJson = contents.modified || null
    const parsedDiff =
      session.target.workflow === 'plan'
        ? parseAndDiffPlanningPr(baseJson, headJson)
        : parseAndDiffAcceptancePr(baseJson, headJson)
    if (!parsedDiff.ok) {
      throw new Error(parsedDiff.error)
    }

    const methods = resolveGitHubPRMergeMethods(details.item.mergeMethodSettings)
    return {
      meta: {
        title: details.item.title,
        state: details.item.state,
        author: details.item.author ?? '',
        sourceBranch: details.item.branchName ?? '',
        targetBranch: details.item.baseRefName ?? 'main',
        url: details.item.url,
        headSha,
        baseSha,
        mergeMethods: methods.methods,
        defaultMergeMethod: methods.defaultMethod,
        canSubmitVerdict: true
      },
      diff: parsedDiff.diff,
      companionPlan,
      comments: (details.comments ?? []).map((comment) => ({
        id: String(comment.id),
        author: comment.author,
        body: comment.body,
        createdAt: comment.createdAt,
        url: comment.url,
        isReviewThread: Boolean(comment.threadId)
      }))
    }
  }

  const api = createTaskPageCodeHubApi(session.sourceContext)
  const args = {
    repoPath: session.repo.path,
    repoId: session.repo.id,
    kind: 'mr' as const,
    iid: session.prNumber
  }
  const [detail, changes, rawComments] = await Promise.all([
    api.viewTask(args),
    api.mrChanges({ repoPath: session.repo.path, repoId: session.repo.id, iid: session.prNumber }),
    api.listComments(args).catch(() => [])
  ])
  const targetChange = changes.find(
    (change) =>
      change.path === session.target.filePath || change.oldPath === session.target.filePath
  )
  if (!targetChange) {
    throw new Error(`未在 MR 变更中找到 ${session.target.filePath}`)
  }
  const reconstructed = reconstructFromUnifiedDiff(
    targetChange.patch,
    targetChange.status === 'added',
    targetChange.status === 'removed'
  )
  const parsedDiff =
    session.target.workflow === 'plan'
      ? parseAndDiffPlanningPr(reconstructed.base, reconstructed.head)
      : parseAndDiffAcceptancePr(reconstructed.base, reconstructed.head)
  if (!parsedDiff.ok) {
    throw new Error(parsedDiff.error)
  }
  const rawState = detail.state
  const mrState =
    rawState === 'merged'
      ? 'merged'
      : rawState === 'closed'
        ? 'closed'
        : rawState === 'draft'
          ? 'draft'
          : 'open'
  return {
    meta: {
      title: detail.title,
      state: mrState,
      author: detail.author ?? '',
      sourceBranch: detail.sourceBranch ?? '',
      targetBranch: detail.targetBranch ?? 'main',
      url: detail.url ?? session.taskItem.url ?? '',
      mergeMethods: ['merge'],
      defaultMergeMethod: 'merge',
      canSubmitVerdict: false
    },
    diff: parsedDiff.diff,
    companionPlan: null,
    comments: rawComments.map((comment) => ({
      id: String(comment.id),
      author: comment.author,
      body: comment.body,
      createdAt: comment.createdAt
    }))
  }
}

export async function postCyclePrComment(
  session: CyclePrReviewSession,
  body: string
): Promise<void> {
  if (session.provider === 'github') {
    const target = getGitHubSourceRuntimeTarget(session.sourceContext)
    const runtimeRepoId = getGitHubRuntimeRepoId(session.sourceContext, session.repo.id)
    const result =
      target.kind === 'environment'
        ? await callRuntimeRpc<{ ok: boolean; error?: string }>(
            target,
            'github.addIssueComment',
            {
              repo: runtimeRepoId,
              number: session.prNumber,
              body,
              type: 'pr',
              prRepo: session.prRepo
            },
            { timeoutMs: 30_000 }
          )
        : await window.api.gh.addIssueComment({
            repoPath: session.repo.path,
            repoId: session.repo.id,
            sourceContext: session.sourceContext,
            number: session.prNumber,
            body,
            type: 'pr',
            prRepo: session.prRepo
          })
    if (!result.ok) {
      throw new Error(result.error ?? '发表评论失败')
    }
    return
  }
  const api = createTaskPageCodeHubApi(session.sourceContext)
  await api.createComment({
    repoPath: session.repo.path,
    repoId: session.repo.id,
    kind: 'mr',
    iid: session.prNumber,
    body
  })
}

export async function postCyclePrVerdict(
  session: Extract<CyclePrReviewSession, { provider: 'github' }>,
  event: ReviewVerdictEvent,
  body: string
): Promise<void> {
  const target = getGitHubSourceRuntimeTarget(session.sourceContext)
  const runtimeRepoId = getGitHubRuntimeRepoId(session.sourceContext, session.repo.id)
  const result = await callRuntimeRpc<{ ok: boolean; error?: string }>(
    target,
    'workbench.review.submitVerdict',
    {
      repo: runtimeRepoId,
      prNumber: session.prNumber,
      event,
      body: body.trim() || undefined,
      prRepo: session.prRepo
    },
    { timeoutMs: 30_000 }
  )
  if (!result.ok) {
    throw new Error(result.error ?? '提交评审结论失败')
  }
}

export async function executeCyclePrMerge(
  session: CyclePrReviewSession,
  method: GitHubPRMergeMethod,
  expectedHeadSha?: string | null
): Promise<void> {
  if (session.provider === 'github') {
    const target = getGitHubSourceRuntimeTarget(session.sourceContext)
    const runtimeRepoId = getGitHubRuntimeRepoId(session.sourceContext, session.repo.id)
    const result =
      target.kind === 'environment'
        ? await callRuntimeRpc<{ ok: boolean; error?: string }>(
            target,
            'github.mergePR',
            {
              repo: runtimeRepoId,
              prNumber: session.prNumber,
              method,
              prRepo: session.prRepo,
              expectedHeadSha: expectedHeadSha ?? null
            },
            { timeoutMs: 30_000 }
          )
        : await window.api.gh.mergePR({
            repoPath: session.repo.path,
            repoId: session.repo.id,
            sourceContext: session.sourceContext,
            prNumber: session.prNumber,
            method,
            prRepo: session.prRepo,
            expectedHeadSha: expectedHeadSha ?? null
          })
    if (!result.ok) {
      throw new Error(result.error ?? '合入 PR 失败')
    }
    return
  }
  const api = createTaskPageCodeHubApi(session.sourceContext)
  await api.mergeMr({
    repoPath: session.repo.path,
    repoId: session.repo.id,
    iid: session.prNumber
  })
}
