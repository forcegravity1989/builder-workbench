import type { ExecutionHostId } from '../../../shared/execution-host/execution-host'
import type { ProjectReviewDirection } from '../../../shared/workbench/project-review-direction'
import { callMetricRuntime } from './metric-runtime-rpc'

export type ProjectReviewScope = {
  repoId: string
  hostId: ExecutionHostId
  runtimeOwnerEnvironmentId?: string
}

export function getProjectReviewDirection(
  scope: ProjectReviewScope,
  selection?: { target: string; publish: string } | null
) {
  return callMetricRuntime<ProjectReviewDirection>(
    { repoId: scope.repoId, hostId: scope.hostId, worktreeId: '' },
    scope.runtimeOwnerEnvironmentId,
    'workbench.projectReviewDirection',
    ({ repoId, hostId }) => ({
      repoId,
      hostId,
      ...(selection === undefined ? {} : { selection })
    })
  )
}
