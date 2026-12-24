import { taskSourceRepos, taskSourceParent } from './project-task-sources'
import type { Repo } from '../../../shared/repository/repo-types'
import { projectTaskRepos } from './shared-task-selection'
import { toast } from 'sonner'
import { useAppStore } from '@/store'
import { projectRepositoryKey } from '../../../shared/workbench/team-project'
import type { CycleTaskReference, CycleTaskSnapshot } from './version-cycle/ports'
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
      projectTaskRepos(current(), taskSourceRepos(useAppStore.getState())).find(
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
  if (!project.repositories.includes(repository)) {
    toast.info('任务所属仓库尚未同步，请在项目总览点「更新资料」后再开工。')
    return
  }
  const repo = projectTaskRepos(project, taskSourceRepos(useAppStore.getState())).find(
    (item) => projectRepositoryKey(item) === repository
  )
  if (repo && !taskSourceParent(repo)) {
    startInRepo(project.id, plan, task, repo.id)
    return
  }
  admitProjectIssue(project, plan, task.reference, repo)
}

export function admitProjectIssue(
  project: SharedProjectVersions,
  plan: { cycleId: string; version: string },
  reference: CycleTaskReference,
  member?: Repo
) {
  const { repository, goalId } = reference
  const origin = getProjectPage()
  const view = useAppStore.getState().activeView
  let taskPage = useAppStore.getState().taskPageData
  const current = () => {
    const state = useAppStore.getState()
    return (
      state.activeView === view &&
      getProjectPage() === origin &&
      (origin !== null || state.taskPageData === taskPage)
    )
  }
  // Native admission calls back only on successful registration. A clone may
  // take minutes, so check the original destination, project revision and task again.
  const resume = async (repoId: string) => {
    if (!current()) {
      return
    }
    try {
      const { issues, failures } = await queryIssues(project.id, plan.version, {
        repository,
        repoId
      })
      if (!current()) {
        return
      }
      const latest = sharedProjectVersions(project.id)
      const fresh = issues.find(
        (row) =>
          row.iid === reference.number &&
          row.reference.repository === repository &&
          row.reference.goalId === goalId &&
          row.reference.provider === reference.provider
      )
      if (
        !fresh ||
        latest?.associationKey !== project.associationKey ||
        latest.revision !== project.revision ||
        !latest.plans.some((item) => item.cycleId === plan.cycleId && item.version === plan.version)
      ) {
        throw new Error(
          failures[0] ?? `无法核对原任务 #${reference.number} 的版本与目标，请刷新任务后重试。`
        )
      }
      startInRepo(project.id, plan, fresh, repoId)
    } catch (cause) {
      if (current()) {
        notifyWorkbenchError('无法打开原任务', cause, '请刷新项目后重试。')
      }
    }
  }
  if (!member) {
    openProjectRepository(repository, resume)
    return
  }
  toast.info(`绑定版本目标需要单独打开 ${member.displayName}`, {
    description: '将在侧栏添加本机已有的代码仓，继续创建工作区。',
    action: {
      label: '添加并继续',
      onClick: async () => {
        if (!current()) {
          return
        }
        const state = useAppStore.getState()
        if (
          !taskSourceRepos(state).some(
            (row) =>
              row.id === member.id &&
              row.path === member.path &&
              projectRepositoryKey(row) === repository
          )
        ) {
          toast.error('项目成员已变化，请刷新后重试。')
          return
        }
        const repo = await state.addRepoPath(member.path, 'git', { runtimeEnvironmentId: null })
        if (!repo || !current()) {
          return
        }
        if (projectRepositoryKey(repo) !== repository) {
          toast.error('仓库地址已变化，请核对后重试。')
          return
        }
        const scope = taskPage.workbenchTaskScope
        // Adding this checkout replaces its projected ID while Tasks stays open.
        if (!origin && scope?.project?.cycleId === plan.cycleId) {
          const repoIds = scope.project.repoIds.map((id) => (id === member.id ? repo.id : id))
          taskPage = {
            ...taskPage,
            preselectedRepoId:
              taskPage.preselectedRepoId === member.id ? repo.id : taskPage.preselectedRepoId,
            workbenchTaskScope: { ...scope, project: { ...scope.project, repoIds } }
          }
          useAppStore.setState({ taskPageData: taskPage })
        }
        await resume(repo.id)
      }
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
