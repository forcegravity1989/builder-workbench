import { z } from 'zod'
import type { CodeHubRemote } from './codehub'
import type { CodeHubMrFileChange } from './codehub-mr-detail'
import type { PRCheckDetail } from './github/checks/check-types'
import type {
  CodeHubComment,
  CodeHubPipeline,
  CodeHubTaskDetail,
  CodeHubTaskItem
} from './codehub-tasks'
import { lazyZodSchema } from './schema/lazy-zod-schema'

const Repo = lazyZodSchema(() =>
  z.object({
    repoPath: z.string().min(1),
    repoId: z.string().nullish(),
    remoteUrl: z.string().min(1).max(2048).optional()
  })
)
const Iid = lazyZodSchema(() => z.number().int().positive())
const Kind = lazyZodSchema(() => z.enum(['issue', 'mr']))
export type CodeHubRepoArgs = z.infer<typeof Repo>

export const CodeHubListTasks = Repo.extend({
  kind: Kind,
  state: lazyZodSchema(() => z.enum(['opened', 'closed', 'merged', 'all'])),
  limit: lazyZodSchema(() => z.number().int().positive().optional()),
  labels: lazyZodSchema(() =>
    z
      .array(
        z
          .string()
          .trim()
          .min(1)
          .regex(/^[^,]+$/, 'CodeHub label names cannot contain commas')
      )
      .optional()
  ),
  scope: lazyZodSchema(() =>
    z.enum(['created_by_me', 'assigned_to_me', 'need_my_review']).optional()
  ),
  search: lazyZodSchema(() => z.string().optional()),
  author: lazyZodSchema(() => z.string().optional()),
  assignee: lazyZodSchema(() => z.string().optional())
})
export const CodeHubCreateIssue = Repo.extend({
  title: lazyZodSchema(() => z.string().trim().min(1)),
  description: lazyZodSchema(() => z.string().optional()),
  assignee: lazyZodSchema(() => z.string().optional())
})
export const CodeHubUpdateIssueTitle = Repo.extend({
  iid: Iid,
  title: lazyZodSchema(() => z.string().trim().min(1))
})
// Labels are replace-semantics (`issue update --labels a,b,c`) unless
// `append` is set. Append uses the issue API `add_labels` field, so names
// already on the issue stay. Names not yet in the project are auto-created.
export const CodeHubUpdateIssueLabels = Repo.extend({
  iid: Iid,
  labels: lazyZodSchema(() => z.array(z.string().trim().min(1))),
  append: lazyZodSchema(() => z.boolean().optional())
})
// Project label names for the issue-detail picker (`project label list`).
export const CodeHubListLabels = Repo
// Project members for the assignee picker (`project member list`); the picker
// filters client-side, so no server query passthrough. extend({}) keeps a
// distinct schema identity so the RPC catalog maps it by its own name.
export const CodeHubListMembers = Repo.extend({})
export type CodeHubProjectMember = {
  id: number
  username: string
  name: string | null
  nameCn: string | null
  avatarUrl: string | null
  state: string
}
export const CodeHubViewer = Repo
export type CodeHubViewerIdentity = { id: number; username: string; name: string; state: string }
export const CodeHubSetIssueState = Repo.extend({
  iid: Iid,
  state: lazyZodSchema(() => z.enum(['open', 'closed'])),
  stateReason: lazyZodSchema(() => z.enum(['completed', 'not_planned', 'duplicate']).nullish()),
  duplicateOf: Iid.nullish()
})
export const CodeHubCloseMr = Repo.extend({ iid: Iid })
export const CodeHubAssignIssue = Repo.extend({
  iid: Iid,
  assignee: lazyZodSchema(() => z.string())
})
export const CodeHubMergeMr = Repo.extend({
  iid: Iid,
  auto: lazyZodSchema(() => z.boolean().optional())
})
export const CodeHubSetReviewers = Repo.extend({
  iid: Iid,
  reviewers: lazyZodSchema(() => z.array(z.string()))
})
export const CodeHubListPipelines = Repo.extend({ iid: Iid })
export const CodeHubMrChecks = Repo.extend({ iid: Iid })
export const CodeHubMrForBranch = Repo.extend({
  sourceBranch: lazyZodSchema(() => z.string().trim().min(1))
})
export const CodeHubMrChanges = Repo.extend({ iid: Iid })
export const CodeHubViewTask = Repo.extend({
  kind: Kind,
  iid: Iid,
  expectedUrl: lazyZodSchema(() => z.string().url().max(8192).optional())
})
export const CodeHubListComments = Repo.extend({
  kind: Kind,
  iid: Iid,
  requireComplete: lazyZodSchema(() => z.boolean().optional()),
  requireCompleteThreads: lazyZodSchema(() => z.boolean().optional())
})
export const CodeHubCreateComment = Repo.extend({
  kind: Kind,
  iid: Iid,
  body: lazyZodSchema(() => z.string()),
  discussionId: lazyZodSchema(() => z.string().min(1).nullish()),
  // MR only: with path + line the note becomes a line-anchored DiffNote
  // (`mr review create --path --line`); startLine anchors a multi-line range.
  path: lazyZodSchema(() => z.string().min(1).nullish()),
  line: lazyZodSchema(() => z.number().int().positive().nullish()),
  startLine: lazyZodSchema(() => z.number().int().positive().nullish())
})
export const CodeHubDeleteComment = Repo.extend({
  kind: Kind,
  iid: Iid,
  commentId: lazyZodSchema(() => z.string().min(1)),
  discussionId: lazyZodSchema(() => z.string().min(1).nullish())
})

export const CODEHUB_REQUEST_SCHEMAS = {
  listTasks: CodeHubListTasks,
  createIssue: CodeHubCreateIssue,
  updateIssueTitle: CodeHubUpdateIssueTitle,
  updateIssueLabels: CodeHubUpdateIssueLabels,
  listLabels: CodeHubListLabels,
  listMembers: CodeHubListMembers,
  viewer: CodeHubViewer,
  setIssueState: CodeHubSetIssueState,
  closeMr: CodeHubCloseMr,
  assignIssue: CodeHubAssignIssue,
  mergeMr: CodeHubMergeMr,
  setReviewers: CodeHubSetReviewers,
  listPipelines: CodeHubListPipelines,
  mrChecks: CodeHubMrChecks,
  mrForBranch: CodeHubMrForBranch,
  mrChanges: CodeHubMrChanges,
  viewTask: CodeHubViewTask,
  listComments: CodeHubListComments,
  createComment: CodeHubCreateComment,
  deleteComment: CodeHubDeleteComment
}

export type CodeHubApi = {
  mrForBranch: (args: z.infer<typeof CodeHubMrForBranch>) => Promise<{
    number: number
    url: string
    state: 'open' | 'merged' | 'closed'
  } | null>
  listTasks: (
    args: z.infer<typeof CodeHubListTasks>
  ) => Promise<{ remote: CodeHubRemote; items: CodeHubTaskItem[]; hasMore: boolean }>
  createIssue: (
    args: z.infer<typeof CodeHubCreateIssue>
  ) => Promise<{ iid: number | null; url: string | null; title: string }>
  updateIssueTitle: (args: z.infer<typeof CodeHubUpdateIssueTitle>) => Promise<void>
  updateIssueLabels: (args: z.infer<typeof CodeHubUpdateIssueLabels>) => Promise<void>
  listLabels: (args: z.infer<typeof CodeHubListLabels>) => Promise<string[]>
  listMembers: (args: z.infer<typeof CodeHubListMembers>) => Promise<CodeHubProjectMember[]>
  viewer: (args: z.infer<typeof CodeHubViewer>) => Promise<CodeHubViewerIdentity>
  setIssueState: (args: z.infer<typeof CodeHubSetIssueState>) => Promise<void>
  closeMr: (args: z.infer<typeof CodeHubCloseMr>) => Promise<void>
  assignIssue: (args: z.infer<typeof CodeHubAssignIssue>) => Promise<void>
  mergeMr: (args: z.infer<typeof CodeHubMergeMr>) => Promise<void>
  setReviewers: (args: z.infer<typeof CodeHubSetReviewers>) => Promise<void>
  listPipelines: (args: z.infer<typeof CodeHubListPipelines>) => Promise<CodeHubPipeline[]>
  mrChecks: (args: z.infer<typeof CodeHubMrChecks>) => Promise<PRCheckDetail[]>
  mrChanges: (args: z.infer<typeof CodeHubMrChanges>) => Promise<CodeHubMrFileChange[]>
  viewTask: (args: z.infer<typeof CodeHubViewTask>) => Promise<CodeHubTaskDetail>
  listComments: (args: z.infer<typeof CodeHubListComments>) => Promise<CodeHubComment[]>
  createComment: (args: z.infer<typeof CodeHubCreateComment>) => Promise<void>
  deleteComment: (args: z.infer<typeof CodeHubDeleteComment>) => Promise<void>
}
export type CodeHubListTasksArgs = Parameters<CodeHubApi['listTasks']>[0]
export type CodeHubListTasksResult = Awaited<ReturnType<CodeHubApi['listTasks']>>

export const CODEHUB_RPC_METHOD_NAMES = Object.keys(CODEHUB_REQUEST_SCHEMAS).map(
  (name) => `codehub.${name}`
)
