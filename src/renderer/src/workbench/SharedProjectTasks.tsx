import { toast } from 'sonner'
import { useAppStore } from '@/store'
import { Button } from '@/components/ui/button'
import { projectRepositoryKey } from '../../../shared/workbench/team-project'
import type { PlanningMaterial } from '../../../shared/workbench/version-material'
import { WorkbenchTaskScopeSchema } from '../../../shared/workbench/task-scope'
import { openManagedIssueDetail, startOrLinkProjectIssue } from './shared-project-issue-return'
import {
  projectExecutionRepos,
  sharedProjectVersions,
  useSharedProjectVersions
} from './shared-project-versions'
import type { ProjectIssueList } from './shared-project-issues'
import { projectTaskPage } from './shared-task-selection'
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
  const repos = useAppStore((s) => s.repos)
  if (
    !project ||
    !project.plans.some((item) => item.cycleId === plan.cycleId && item.version === plan.version)
  ) {
    return <p className="bwo-muted">正在读取任务来源…</p>
  }
  const { version } = plan
  const linked = projectExecutionRepos(project, repos)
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
  const scope = {
    version,
    homeHostId: 'local' as const,
    goalId,
    goalLabel: goal && `${goal.goalId} · ${goal.title}`,
    references: issues.map((task) => task.reference)
  }
  const openTasks = (filter: boolean) => {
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
    const refs =
      goalId && filter ? scope.references.filter((ref) => byRemote.has(ref.repository)) : []
    const provider = refs.some((ref) => ref.provider === 'github')
      ? 'github'
      : refs.length
        ? 'codehub'
        : versionTaskRepoProvider(linked[0])
    const page = projectTaskPage(linked, provider)
    if (filter) {
      page.workbenchTaskScope = WorkbenchTaskScopeSchema.parse({ ...scope, references: refs })
    }
    useAppStore.getState().openTaskPage(page, { returnToPreviousView: true })
  }
  const model = {
    workbenchScopeActive: true,
    workbenchScope: scope,
    workbenchScopeLoading: !list,
    workbenchScopeReadyCount: issues.length,
    workbenchScopeMissing: [],
    workbenchScopeError: list?.failures.join('\n'),
    clearWorkbenchVersion: () => openTasks(false),
    clearWorkbenchGoal: () => openManagedProject(projectId, 'tasks', version)
  }
  return (
    <section aria-label={`${version} 版本任务`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <TaskPageScopeHeader model={model} />
        {linked.length > 0 && (
          <Button
            size="sm"
            variant="outline"
            disabled={!!goalId && !list}
            onClick={() => openTasks(true)}
          >
            打开已关联仓库的任务页
          </Button>
        )}
      </div>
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
              context={`${repository} · ${task.reference.goalId ?? '未分目标'}`}
              onOpen={() => void openManagedIssueDetail(task, current)}
              onStart={() => startOrLinkProjectIssue(project, version, task)}
              actionLabel={repo ? `开工或打开 ${label}` : `关联代码仓后开工或打开 ${label}`}
            />
          )
        })}
      </div>
      <TaskPageScopeFooter model={model} />
    </section>
  )
}
