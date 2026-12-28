import { defineMethod, notShared } from '../core'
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
    ...notShared('workspace'),
    params: CodeHubMrForBranch,
    handler: (params, { runtime }) => runtime.codehub.mrForBranch(params)
  }),
  defineMethod({
    name: 'codehub.viewer',
    ...notShared('workspace'),
    params: CodeHubViewer,
    handler: (params, { runtime }) => runtime.codehub.viewer(params)
  }),
  defineMethod({
    name: 'codehub.listTasks',
    ...notShared('workspace'),
    params: CodeHubListTasks,
    handler: (params, { runtime }) => runtime.codehub.listTasks(params)
  }),
  defineMethod({
    name: 'codehub.createIssue',
    ...notShared('workspace'),
    params: CodeHubCreateIssue,
    handler: (params, { runtime }) => runtime.codehub.createIssue(params)
  }),
  defineMethod({
    name: 'codehub.updateIssueTitle',
    ...notShared('workspace'),
    params: CodeHubUpdateIssueTitle,
    handler: (params, { runtime }) => runtime.codehub.updateIssueTitle(params)
  }),
  defineMethod({
    name: 'codehub.updateIssueLabels',
    ...notShared('workspace'),
    params: CodeHubUpdateIssueLabels,
    handler: (params, { runtime }) => runtime.codehub.updateIssueLabels(params)
  }),
  defineMethod({
    name: 'codehub.listLabels',
    ...notShared('workspace'),
    params: CodeHubListLabels,
    handler: (params, { runtime }) => runtime.codehub.listLabels(params)
  }),
  defineMethod({
    name: 'codehub.listMembers',
    ...notShared('workspace'),
    params: CodeHubListMembers,
    handler: (params, { runtime }) => runtime.codehub.listMembers(params)
  }),
  defineMethod({
    name: 'codehub.setIssueState',
    ...notShared('workspace'),
    params: CodeHubSetIssueState,
    handler: (params, { runtime }) => runtime.codehub.setIssueState(params)
  }),
  defineMethod({
    name: 'codehub.closeMr',
    ...notShared('workspace'),
    params: CodeHubCloseMr,
    handler: (params, { runtime }) => runtime.codehub.closeMr(params)
  }),
  defineMethod({
    name: 'codehub.assignIssue',
    ...notShared('workspace'),
    params: CodeHubAssignIssue,
    handler: (params, { runtime }) => runtime.codehub.assignIssue(params)
  }),
  defineMethod({
    name: 'codehub.mergeMr',
    ...notShared('workspace'),
    params: CodeHubMergeMr,
    handler: (params, { runtime }) => runtime.codehub.mergeMr(params)
  }),
  defineMethod({
    name: 'codehub.setReviewers',
    ...notShared('workspace'),
    params: CodeHubSetReviewers,
    handler: (params, { runtime }) => runtime.codehub.setReviewers(params)
  }),
  defineMethod({
    name: 'codehub.listPipelines',
    ...notShared('workspace'),
    params: CodeHubListPipelines,
    handler: (params, { runtime }) => runtime.codehub.listPipelines(params)
  }),
  defineMethod({
    name: 'codehub.mrChecks',
    ...notShared('workspace'),
    params: CodeHubMrChecks,
    handler: (params, { runtime }) => runtime.codehub.mrChecks(params)
  }),
  defineMethod({
    name: 'codehub.mrChanges',
    ...notShared('workspace'),
    params: CodeHubMrChanges,
    handler: (params, { runtime }) => runtime.codehub.mrChanges(params)
  }),
  defineMethod({
    name: 'codehub.viewTask',
    ...notShared('workspace'),
    params: CodeHubViewTask,
    handler: (params, { runtime }) => runtime.codehub.viewTask(params)
  }),
  defineMethod({
    name: 'codehub.listComments',
    ...notShared('workspace'),
    params: CodeHubListComments,
    handler: (params, { runtime }) => runtime.codehub.listComments(params)
  }),
  defineMethod({
    name: 'codehub.createComment',
    ...notShared('workspace'),
    params: CodeHubCreateComment,
    handler: (params, { runtime }) => runtime.codehub.createComment(params)
  }),
  defineMethod({
    name: 'codehub.deleteComment',
    ...notShared('workspace'),
    params: CodeHubDeleteComment,
    handler: (params, { runtime }) => runtime.codehub.deleteComment(params)
  })
]
