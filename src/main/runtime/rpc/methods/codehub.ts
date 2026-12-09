import { defineMethod } from '../core'
import {
  CodeHubListTasks,
  CodeHubViewer,
  CodeHubCreateIssue,
  CodeHubUpdateIssueTitle,
  CodeHubUpdateIssueLabels,
  CodeHubListLabels,
  CodeHubListMembers,
  CodeHubSetIssueState,
  CodeHubCloseMr,
  CodeHubAssignIssue,
  CodeHubMergeMr,
  CodeHubSetReviewers,
  CodeHubListPipelines,
  CodeHubMrChecks,
  CodeHubMrForBranch,
  CodeHubMrChanges,
  CodeHubViewTask,
  CodeHubListComments,
  CodeHubCreateComment,
  CodeHubDeleteComment
} from '../../../../shared/codehub-api'

export const CODEHUB_METHODS = [
  defineMethod({
    name: 'codehub.mrForBranch',
    permission: 'workspace',
    share: 'not-shared',
    params: CodeHubMrForBranch,
    handler: (params, { runtime }) => runtime.codehub.mrForBranch(params)
  }),
  defineMethod({
    name: 'codehub.viewer',
    permission: 'workspace',
    share: 'not-shared',
    params: CodeHubViewer,
    handler: (params, { runtime }) => runtime.codehub.viewer(params)
  }),
  defineMethod({
    name: 'codehub.listTasks',
    permission: 'workspace',
    share: 'not-shared',
    params: CodeHubListTasks,
    handler: (params, { runtime }) => runtime.codehub.listTasks(params)
  }),
  defineMethod({
    name: 'codehub.createIssue',
    permission: 'workspace',
    share: 'not-shared',
    params: CodeHubCreateIssue,
    handler: (params, { runtime }) => runtime.codehub.createIssue(params)
  }),
  defineMethod({
    name: 'codehub.updateIssueTitle',
    permission: 'workspace',
    share: 'not-shared',
    params: CodeHubUpdateIssueTitle,
    handler: (params, { runtime }) => runtime.codehub.updateIssueTitle(params)
  }),
  defineMethod({
    name: 'codehub.updateIssueLabels',
    permission: 'workspace',
    share: 'not-shared',
    params: CodeHubUpdateIssueLabels,
    handler: (params, { runtime }) => runtime.codehub.updateIssueLabels(params)
  }),
  defineMethod({
    name: 'codehub.listLabels',
    permission: 'workspace',
    share: 'not-shared',
    params: CodeHubListLabels,
    handler: (params, { runtime }) => runtime.codehub.listLabels(params)
  }),
  defineMethod({
    name: 'codehub.listMembers',
    permission: 'workspace',
    share: 'not-shared',
    params: CodeHubListMembers,
    handler: (params, { runtime }) => runtime.codehub.listMembers(params)
  }),
  defineMethod({
    name: 'codehub.setIssueState',
    permission: 'workspace',
    share: 'not-shared',
    params: CodeHubSetIssueState,
    handler: (params, { runtime }) => runtime.codehub.setIssueState(params)
  }),
  defineMethod({
    name: 'codehub.closeMr',
    permission: 'workspace',
    share: 'not-shared',
    params: CodeHubCloseMr,
    handler: (params, { runtime }) => runtime.codehub.closeMr(params)
  }),
  defineMethod({
    name: 'codehub.assignIssue',
    permission: 'workspace',
    share: 'not-shared',
    params: CodeHubAssignIssue,
    handler: (params, { runtime }) => runtime.codehub.assignIssue(params)
  }),
  defineMethod({
    name: 'codehub.mergeMr',
    permission: 'workspace',
    share: 'not-shared',
    params: CodeHubMergeMr,
    handler: (params, { runtime }) => runtime.codehub.mergeMr(params)
  }),
  defineMethod({
    name: 'codehub.setReviewers',
    permission: 'workspace',
    share: 'not-shared',
    params: CodeHubSetReviewers,
    handler: (params, { runtime }) => runtime.codehub.setReviewers(params)
  }),
  defineMethod({
    name: 'codehub.listPipelines',
    permission: 'workspace',
    share: 'not-shared',
    params: CodeHubListPipelines,
    handler: (params, { runtime }) => runtime.codehub.listPipelines(params)
  }),
  defineMethod({
    name: 'codehub.mrChecks',
    permission: 'workspace',
    share: 'not-shared',
    params: CodeHubMrChecks,
    handler: (params, { runtime }) => runtime.codehub.mrChecks(params)
  }),
  defineMethod({
    name: 'codehub.mrChanges',
    permission: 'workspace',
    share: 'not-shared',
    params: CodeHubMrChanges,
    handler: (params, { runtime }) => runtime.codehub.mrChanges(params)
  }),
  defineMethod({
    name: 'codehub.viewTask',
    permission: 'workspace',
    share: 'not-shared',
    params: CodeHubViewTask,
    handler: (params, { runtime }) => runtime.codehub.viewTask(params)
  }),
  defineMethod({
    name: 'codehub.listComments',
    permission: 'workspace',
    share: 'not-shared',
    params: CodeHubListComments,
    handler: (params, { runtime }) => runtime.codehub.listComments(params)
  }),
  defineMethod({
    name: 'codehub.createComment',
    permission: 'workspace',
    share: 'not-shared',
    params: CodeHubCreateComment,
    handler: (params, { runtime }) => runtime.codehub.createComment(params)
  }),
  defineMethod({
    name: 'codehub.deleteComment',
    permission: 'workspace',
    share: 'not-shared',
    params: CodeHubDeleteComment,
    handler: (params, { runtime }) => runtime.codehub.deleteComment(params)
  })
]
