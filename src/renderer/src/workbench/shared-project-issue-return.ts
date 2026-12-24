import { projectTaskRepos } from './shared-task-selection'
import { toast } from 'sonner'
import { useAppStore } from '@/store'
import { projectRepositoryKey } from '../../../shared/workbench/team-project'
import type { CycleTaskSnapshot } from './version-cycle/ports'
import { getRepoTaskSourceContext, getTaskPageGitHubItemSource } from './task-source-context'
import { openIssueWorkspaceOrStart } from './issue-start-action'
import { queryIssues } from './shared-project-issues'
import { getProjectPage } from './project-page-state'
import { nativeTaskPortDeps } from './native-task-port'
import { openTaskDetail } from './task-port'
import { notifyWorkbenchError } from './error-feedback'
import {
  projectExecutionRepos,
  type SharedProjectVersions,
  sharedProjectVersions
} from './shared-project-versions'

export async function openManagedIssueDetail(
  task: CycleTaskSnapshot,
  current: () => SharedProjectVersions
) {
  try {
    const resolve = () =>
      projectTaskRepos(current(), useAppStore.getState().repos).find(
        (row) => projectRepositoryKey(row) === task.reference.repository
      )
    const repo = resolve()
    if (!repo) {
      if (!/^https?:\/\//i.test(task.url)) {
        throw new Error('无法确认任务地址。')
      }
      await window.api.shell.openUrl(task.url)
      return
    }
    const deps = nativeTaskPortDeps()
    await openTaskDetail(
      {
        ...deps,
        repos: () => [repo],
        openTaskPage: (page, options) => {
          if (resolve()?.id !== repo.id) {
            throw new Error('本机代码仓已变化。')
          }
          deps.openTaskPage(page, options)
        }
      },
      task,
      { hostId: 'local', repoId: repo.id }
    )
  } catch (cause) {
    notifyWorkbenchError('无法打开任务', cause, '请刷新项目后重试。')
  }
}

export function openProjectRepository(
  repository: string,
  resume?: (repoId: string) => Promise<void>
) {
  toast.info(`请打开或克隆 ${repository}`)
  useAppStore.getState().openModal('add-repo', {
    stayOnProjectWall: true,
    repoGroupTarget: {
      hostId: 'local',
      // Use the native Git-only picker without suggesting a virtual group.
      label: '',
      onRepositoryAdded: async (repoId: string, hostId?: string) => {
        const match = projectExecutionRepos(
          { repositories: [repository] },
          useAppStore.getState().repos
        )
        if ((hostId && hostId !== 'local') || !match.some((repo) => repo.id === repoId)) {
          toast.error(`添加的代码仓与 ${repository} 不一致，请核对仓库地址。`)
          return
        }
        await resume?.(repoId)
      }
    }
  })
}

export function startProjectIssue(
  source: { id: string; associationKey: string; revision: string | null },
  version: string | null,
  task: CycleTaskSnapshot
) {
  const project = sharedProjectVersions(source.id)
  if (
    !project ||
    project.revision !== source.revision ||
    project.associationKey !== source.associationKey
  ) {
    toast.error('项目版本已变化，请刷新后重试。')
    return
  }
  const plan = project.plans.find((item) => item.version === version)
  const { repository, goalId } = task.reference
  if (!plan || (goalId && !plan.goals.some((goal) => goal.goalId === goalId))) {
    toast.info('请先归档本版计划和目标，再从任务开工。')
    return
  }
  const repo = projectTaskRepos(project, useAppStore.getState().repos).find(
    (item) => projectRepositoryKey(item) === repository
  )
  if (repo) {
    startInRepo(project.id, plan, task, repo.id)
    return
  }
  const origin = getProjectPage()
  // Native admission calls back only on successful registration. A clone may
  // take minutes, so check the original destination, project revision and task again.
  openProjectRepository(repository, async (repoId) => {
    if (getProjectPage() !== origin) {
      return
    }
    try {
      const { issues, failures } = await queryIssues(project.id, plan.version, {
        repository,
        repoId
      })
      if (getProjectPage() !== origin) {
        return
      }
      const latest = sharedProjectVersions(project.id)
      const fresh = issues.find(
        (row) =>
          row.iid === task.iid &&
          row.reference.repository === repository &&
          row.reference.goalId === goalId &&
          row.reference.provider === task.reference.provider
      )
      if (
        !fresh ||
        latest?.associationKey !== project.associationKey ||
        latest.revision !== project.revision ||
        !latest.plans.some((item) => item.cycleId === plan.cycleId && item.version === plan.version)
      ) {
        throw new Error(
          failures[0] ?? `无法核对原任务 #${task.iid} 的版本与目标，请刷新任务后重试。`
        )
      }
      startInRepo(project.id, plan, fresh, repoId)
    } catch (cause) {
      notifyWorkbenchError('无法打开原任务', cause, '请刷新项目后重试。')
    }
  })
}

function startInRepo(
  projectId: string,
  plan: { cycleId: string; version: string },
  task: CycleTaskSnapshot,
  repoId: string
) {
  const repo = projectExecutionRepos(
    { repositories: [task.reference.repository] },
    useAppStore.getState().repos
  ).find((item) => item.id === repoId)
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
    toast.error('无法确认任务来源，请核对本机代码仓。')
  }
}
