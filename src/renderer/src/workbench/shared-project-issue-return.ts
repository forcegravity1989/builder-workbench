import { toast } from 'sonner'
import { useAppStore } from '@/store'
import { projectRepositoryKey } from '../../../shared/workbench/team-project'
import type { CycleTaskSnapshot } from './version-cycle/ports'
import { getRepoTaskSourceContext, getTaskPageGitHubItemSource } from './task-source-context'
import { openIssueWorkspaceOrStart } from './issue-start-action'
import { queryIssues } from './shared-project-issues'
import {
  initialProjectLinks,
  pendingProjectIssue,
  projectExecutionRepos,
  setPendingProjectIssue,
  sharedProjectVersions
} from './shared-project-versions'

export function cancelProjectIssue(projectId: string) {
  if (pendingProjectIssue?.projectId === projectId) {
    setPendingProjectIssue(null)
  }
}

export function startProjectIssue(
  projectId: string,
  plan: { cycleId: string; version: string },
  task: CycleTaskSnapshot,
  repoId: string,
  close: () => void
) {
  const project = sharedProjectVersions(projectId)
  if (
    !project ||
    !project.plans.some((row) => row.cycleId === plan.cycleId && row.version === plan.version)
  ) {
    toast.error('项目版本已变化，请刷新后重试。')
    return
  }
  const repos = useAppStore.getState().repos
  const links = initialProjectLinks(
    project.associationKey,
    project.anchorId,
    project.repositories,
    repos
  )
  const repo = projectExecutionRepos({ ...project, links }, repos).find(
    (item) => item.id === repoId && projectRepositoryKey(item) === task.reference.repository
  )
  const source =
    repo &&
    (task.reference.provider === 'github'
      ? getTaskPageGitHubItemSource(repo, { type: 'issue', number: task.iid, url: task.url })
      : getRepoTaskSourceContext(repo, 'codehub'))
  if (
    !source ||
    source.repoId !== repoId ||
    !openIssueWorkspaceOrStart({
      task: { ...task, source },
      version: plan.version,
      project: { id: projectId, cycleId: plan.cycleId }
    })
  ) {
    toast.error('无法确认任务来源，请核对关联代码仓。')
    return
  }
  close()
}

// A clone can leave the dialog open for minutes. Re-read only the intended
// repository and do not dispatch after a cancellation, login change or new selection.
export function resumeProjectIssue(
  projectId: string,
  selected: Record<string, string>,
  close: () => void
) {
  const request = pendingProjectIssue
  if (!request || request.projectId !== projectId) {
    return
  }
  const { repository, version, iid } = request
  const repoId = selected[repository]
  if (!repoId) {
    cancelProjectIssue(projectId)
    toast.info(`尚未关联 ${repository}，未打开 #${iid}。`)
    return
  }
  void queryIssues(projectId, version, { repository, repoId })
    .then(({ issues, failures }) => {
      if (pendingProjectIssue !== request) {
        return
      }
      const latest = sharedProjectVersions(projectId)
      const task = issues.find(
        (row) =>
          row.iid === iid &&
          row.reference.repository === repository &&
          row.reference.goalId === request.goalId
      )
      if (
        !task ||
        latest?.associationKey !== request.associationKey ||
        latest.revision !== request.revision
      ) {
        throw new Error(failures[0] ?? `无法核对原任务 #${iid} 的版本与目标，请刷新任务后重试。`)
      }
      startProjectIssue(projectId, request, task, repoId, close)
      cancelProjectIssue(projectId)
    })
    .catch((reason) => {
      if (pendingProjectIssue === request) {
        cancelProjectIssue(projectId)
        toast.error(reason instanceof Error ? reason.message : '关联已保存，无法读取原任务。')
      }
    })
}
