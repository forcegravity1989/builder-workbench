import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { useAppStore } from '@/store'
import { Button } from '@/components/ui/button'
import { projectRepositoryKey } from '../../../shared/workbench/team-project'
import type { PlanningMaterial } from '../../../shared/workbench/version-material'
import { getRepoTaskSourceContext, getTaskPageGitHubItemSource } from './task-source-context'
import {
  projectExecutionRepos,
  sharedProjectVersions,
  useSharedProjectVersions
} from './shared-project-versions'
import { readProjectIssues, type ProjectIssueList } from './shared-project-issues'
import { openIssueWorkspaceOrStart } from './issue-start-action'
import { projectTaskPage } from './shared-task-selection'
import { versionTaskRepoProvider } from './task-scope-load'

export function SharedProjectTasks({
  projectId,
  plan,
  onLink,
  onOpen,
  compact,
  goalId
}: {
  projectId: string
  plan: PlanningMaterial
  onLink: (identity: string) => void
  onOpen: () => void
  compact?: boolean
  goalId?: string
}) {
  const project = useSharedProjectVersions().find((item) => item.id === projectId)
  const repos = useAppStore((state) => state.repos)
  const linked = project ? projectExecutionRepos(project, repos) : []
  const [retry, setRetry] = useState(0)
  const [read, setRead] = useState<{ key: string; list: ProjectIssueList }>()
  const key = JSON.stringify([
    projectId,
    project?.associationKey,
    project?.revision,
    plan.cycleId,
    plan.version,
    retry
  ])
  const ready = project?.plans.some(
    (item) => item.cycleId === plan.cycleId && item.version === plan.version
  )
  useEffect(() => {
    if (!ready) {
      return
    }
    let active = true
    void readProjectIssues(projectId, plan.version).then(
      (list) => {
        if (active) {
          setRead({ key, list })
        }
      },
      (reason) => {
        if (active) {
          setRead({
            key,
            list: {
              issues: [],
              failures: [reason instanceof Error ? reason.message : '读取任务失败']
            }
          })
        }
      }
    )
    return () => {
      active = false
    }
  }, [key, ready, projectId, plan.version])
  const list = read?.key === key ? read.list : undefined
  const issues = list?.issues.filter((task) => !goalId || task.reference.goalId === goalId)
  if (!project || !ready) {
    return null
  }
  const valid = () => {
    const latest = sharedProjectVersions(projectId)
    if (latest?.associationKey !== project.associationKey || latest.revision !== project.revision) {
      toast.error('项目版本已变化，请刷新后重试。')
      return false
    }
    return true
  }
  if (compact) {
    return (
      <span className="pcard-muted">
        {!list
          ? '任务读取中'
          : list.failures.length
            ? '任务总数未知'
            : `任务 ${list.issues.filter((row) => row.state.toLowerCase() === 'closed').length}/${list.issues.length}`}
      </span>
    )
  }
  return (
    <section aria-label={`${plan.version} 版本任务`} className="space-y-2 text-sm">
      <div className="flex items-center gap-2">
        <strong>
          {!list
            ? '正在读取任务…'
            : list.failures.length
              ? '任务总数未知'
              : `任务 ${issues?.filter((item) => item.state.toLowerCase() === 'closed').length}/${
                  issues?.length
                }`}
        </strong>
        <Button size="sm" variant="ghost" onClick={() => setRetry((n) => n + 1)}>
          刷新任务
        </Button>
        {linked.length > 0 && (
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              if (!valid()) {
                return
              }
              onOpen()
              useAppStore
                .getState()
                .openTaskPage(projectTaskPage(linked, versionTaskRepoProvider(linked[0])))
            }}
          >
            打开任务页
          </Button>
        )}
      </div>
      {list?.failures.map((message) => (
        <p key={message} className="break-all text-muted-foreground">
          {message}
        </p>
      ))}
      {issues?.map((task) => {
        const { repository, provider } = task.reference
        const repo = linked.find((item) => projectRepositoryKey(item) === repository)
        const label = task.reference.goalId ?? '未分目标'
        return (
          <div key={`${repository}#${task.iid}`} className="flex items-center gap-2">
            <div className="min-w-0 flex-1 break-words">
              <div className="break-all text-xs text-muted-foreground">
                {repository} · {label} ·{' '}
                {task.state.toLowerCase() === 'closed' ? '已关闭' : '进行中'}
              </div>
              #{task.iid} {task.title}
            </div>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                if (!valid()) {
                  return
                }
                if (!repo) {
                  onLink(repository)
                  return
                }
                const source =
                  provider === 'github'
                    ? getTaskPageGitHubItemSource(repo, {
                        type: 'issue',
                        number: task.iid,
                        url: task.url
                      })
                    : getRepoTaskSourceContext(repo, 'codehub')
                if (
                  !source ||
                  source.repoId !== repo.id ||
                  !openIssueWorkspaceOrStart({
                    task: { ...task, source },
                    version: plan.version,
                    project: { id: project.id, cycleId: plan.cycleId }
                  })
                ) {
                  toast.error('无法确认任务来源，请核对关联代码仓。')
                  return
                }
                onOpen()
              }}
            >
              {repo ? '开工或打开' : '关联代码仓'}
            </Button>
          </div>
        )
      })}
    </section>
  )
}
