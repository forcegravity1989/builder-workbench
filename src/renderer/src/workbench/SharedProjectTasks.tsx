import { taskSourceRepos } from './project-task-sources'
import { goalOrdinal } from './version-labels'
import { toast } from 'sonner'
import { useAppStore } from '@/store'
import { projectRepositoryKey } from '../../../shared/workbench/team-project'
import type { PlanningMaterial } from '../../../shared/workbench/version-material'
import { openManagedIssueDetail, startProjectIssue } from './shared-project-issue-return'
import { sharedProjectVersions, useSharedProjectVersions } from './shared-project-versions'
import type { ProjectIssueList } from './shared-project-issues'
import { projectTaskPage, projectTaskRepos } from './shared-task-selection'
import { versionTaskRepoProvider } from './task-scope-load'
import { TaskPageScopeHeader, TaskPageScopeFooter } from './TaskScopePanel'
import { PlanningTaskRow } from './version-planning/PlanningGoalTasks'
import { openManagedProject } from './project-destination'
import './version-planning/version-planning.css'

// The full native Tasks page requires a registered repository. The planning rows
// also work before cloning, with the same Issue identity and workspace action.
export function SharedProjectTasks({
  projectId,
  plan,
  list,
  goalId
}: {
  projectId: string
  plan: PlanningMaterial
  list?: ProjectIssueList
  goalId?: string
}) {
  const project = useSharedProjectVersions().find((item) => item.id === projectId)
  const repos = useAppStore(taskSourceRepos)
  if (
    !project ||
    !project.plans.some((item) => item.cycleId === plan.cycleId && item.version === plan.version)
  ) {
    return <p className="bwo-muted">正在读取任务来源…</p>
  }
  const { version } = plan
  const linked = projectTaskRepos(project, repos)
  const byRemote = new Map(linked.map((repo) => [projectRepositoryKey(repo), repo]))
  const current = () => {
    const latest = sharedProjectVersions(projectId)
    if (latest?.associationKey !== project.associationKey || latest.revision !== project.revision) {
      throw new Error('项目版本已变化，请刷新后重试。')
    }
    return latest
  }
  const issues = list?.issues.filter((task) => !goalId || task.reference.goalId === goalId) ?? []
  const goal = plan.goals.find((item) => item.goalId === goalId)
  const ordinal = (id?: string) => {
    const index = plan.goals.findIndex((g) => g.goalId === id)
    return index === -1 ? '未分目标' : goalOrdinal(index)
  }
  const scope = {
    version,
    homeHostId: 'local' as const,
    goalId,
    goalLabel: goal && `${ordinal(goal.goalId)} · ${goal.title}`,
    references: issues.map((task) => task.reference)
  }
  // Leaving the version intentionally opens ordinary Tasks. Scoped starts stay
  // on the planning rows so they retain the project cycle and exact repository.
  const clearWorkbenchVersion = () => {
    try {
      current()
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : '请刷新项目后重试。')
      return
    }
    if (!linked.length) {
      openManagedProject(projectId, 'overview')
      return
    }
    const page = projectTaskPage(linked, versionTaskRepoProvider(linked[0]))
    useAppStore.getState().openTaskPage(page, { returnToPreviousView: true })
  }
  const model = {
    workbenchScopeActive: true,
    workbenchScope: scope,
    workbenchScopeLoading: !list,
    workbenchScopeReadyCount: issues.length,
    workbenchScopeMissing: [],
    workbenchScopeError: list?.failures.join('\n'),
    clearWorkbenchVersion,
    clearWorkbenchGoal: () => openManagedProject(projectId, 'tasks', version)
  }
  return (
    <section aria-label={`${version} 版本任务`}>
      <TaskPageScopeHeader model={model} />
      {!list && (
        <p className="bwo-muted py-4" role="status">
          正在读取任务…
        </p>
      )}
      <div className="g3-tasks">
        {issues.map((task) => {
          const { repository } = task.reference
          const repo = byRemote.get(repository)
          const label = `${repository} #${task.iid}`
          return (
            <PlanningTaskRow
              key={label}
              task={task}
              context={`${repository} · ${ordinal(task.reference.goalId)}`}
              onOpen={() => void openManagedIssueDetail(task, current)}
              onStart={() => startProjectIssue(project, version, task)}
              actionLabel={repo ? `开工或打开 ${label}` : `打开或克隆代码仓后开工 ${label}`}
            />
          )
        })}
      </div>
      <TaskPageScopeFooter model={model} />
    </section>
  )
}
