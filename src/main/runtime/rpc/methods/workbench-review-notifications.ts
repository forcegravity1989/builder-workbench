import { hostname, userInfo } from 'node:os'
import { getRepoRoutingConnectionId } from '../../../../shared/execution-host/execution-host'
import { getRemoteRuntimeCallerIdentity } from '../../../../shared/remote-runtime-caller-identity'
import { PullRequest } from '../../../../shared/rpc-contract/github/github-pull-request-params'
import { defineWorkbenchMethod } from '../../../workbench/workbench-rpc-observability'
import {
  ReviewDismissSchema,
  ReviewRequestSchema,
  ReviewResolveRepoSchema
} from '../../../../shared/workbench/pr-review-request'
import { SubmitReviewVerdictSchema } from '../../../../shared/workbench/cycle-pr-review'
import { submitGitHubPrReviewVerdict } from '../../../workbench/review-verdict'
import { resolveCanonicalGitHubReviewRepo } from '../../../workbench/review-repo-resolve'
import {
  dismissReviewRequest,
  readReviewInbox,
  receiveReviewRequest
} from '../../../workbench/review-inbox'

export const WORKBENCH_REVIEW_NOTIFICATION_METHODS = [
  defineWorkbenchMethod({
    name: 'workbench.review.comments',
    permission: 'workspace',
    params: PullRequest,
    handler: async (params, { runtime }) => ({
      complete: true,
      comments: await runtime.getRepoPRComments(
        params.repo,
        params.prNumber,
        params.prRepo ?? null,
        { noCache: true, requireCompleteThreads: true }
      )
    })
  }),
  defineWorkbenchMethod({
    name: 'workbench.review.identity',
    permission: 'workspace',
    params: null,
    handler: () => ({
      sender: (
        getRemoteRuntimeCallerIdentity()?.name ?? `${userInfo().username}@${hostname()}`
      ).slice(0, 100)
    })
  }),
  defineWorkbenchMethod({
    name: 'workbench.review.receive',
    permission: 'workspace',
    params: ReviewRequestSchema,
    handler: async (request, { pairedDeviceId, authenticatedCallerFingerprint }) => {
      const accepted = await receiveReviewRequest({
        ...request,
        senderId: pairedDeviceId ?? authenticatedCallerFingerprint ?? 'local',
        receivedAt: new Date().toISOString()
      })
      return { accepted }
    }
  }),
  defineWorkbenchMethod({
    name: 'workbench.review.inbox',
    permission: 'workspace',
    params: null,
    handler: () => readReviewInbox()
  }),
  defineWorkbenchMethod({
    name: 'workbench.review.dismiss',
    permission: 'workspace',
    params: ReviewDismissSchema,
    handler: async ({ repo, prNumber, seenReceivedAt }) => ({
      dismissed: await dismissReviewRequest(repo, prNumber, seenReceivedAt)
    })
  }),
  defineWorkbenchMethod({
    name: 'workbench.review.resolveRepo',
    permission: 'workspace',
    params: ReviewResolveRepoSchema,
    handler: async (params, { runtime }) => {
      const repoRecord = await runtime.showRepo(params.repo)
      return resolveCanonicalGitHubReviewRepo({
        repoPath: repoRecord.path,
        owner: params.owner,
        repo: params.ownerRepo,
        host: params.host,
        connectionId: getRepoRoutingConnectionId(repoRecord)
      })
    }
  }),
  defineWorkbenchMethod({
    name: 'workbench.review.submitVerdict',
    permission: 'workspace',
    params: SubmitReviewVerdictSchema,
    handler: async (params, { runtime }) => {
      const repoRecord = await runtime.showRepo(params.repo)
      return submitGitHubPrReviewVerdict({
        repoPath: repoRecord.path,
        prNumber: params.prNumber,
        event: params.event,
        body: params.body,
        connectionId: getRepoRoutingConnectionId(repoRecord),
        ownerRepoOverride: params.prRepo ?? null
      })
    }
  })
]
