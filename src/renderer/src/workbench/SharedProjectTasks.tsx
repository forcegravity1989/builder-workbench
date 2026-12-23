import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { useAppStore } from '@/store'
import { Button } from '@/components/ui/button'
import { projectRepositoryKey } from '../../../shared/workbench/team-project'
import type { PlanningMaterial } from '../../../shared/workbench/version-material'
import { cancelProjectIssue, startProjectIssue } from './shared-project-issue-return'
import {
  projectExecutionRepos,
  setPendingProjectIssue,
  sharedProjectVersions,
  useSharedProjectVersions
} from './shared-project-versions'
import { readProjectIssues, type ProjectIssueList } from './shared-project-issues'
import { projectTaskPage } from './shared-task-selection'
import { versionTaskRepoProvider } from './task-scope-load'

export function SharedProjectTasks({
  projectId,
  plan,
  onLink,
  onOpen,
  compact,
  deferred,
  goalId
}: {
  projectId: string
  plan: PlanningMaterial
  onLink: (identity: string) => void
  onOpen: () => void
  compact?: boolean
  deferred?: boolean
  goalId?: string
}) {
  const project = useSharedProjectVersions().find((item) => item.id === projectId)
  const repos = useAppStore((state) => state.repos)
  const linked = project ? projectExecutionRepos(project, repos) : []
  const [show, setShow] = useState(!deferred)
  const [expanded, setExpanded] = useState(false)
  const [retry, setRetry] = useState(0)
  const [read, setRead] = useState<{ key: string; list: ProjectIssueList }>()
  const key = JSON.stringify([
    projectId,
    project?.associationKey,
    project?.revision,
    project?.links,
    plan.cycleId,
    plan.version,
    retry
  ])
  const ready = project?.plans.some(
    (item) => item.cycleId === plan.cycleId && item.version === plan.version
  )
  useEffect(() => {
    if (!ready || !show) {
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
  }, [key, ready, show, projectId, plan.version])
  const list = read?.key === key ? read.list : undefined
  const issues = list?.issues.filter((task) => !goalId || task.reference.goalId === goalId)
  if (!project || !ready) {
    return null
  }
  if (!show) {
    return (
      <Button size="sm" variant="outline" onClick={() => setShow(true)}>
        查看本版任务
      </Button>
    )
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
      {issues?.slice(0, expanded ? undefined : 5).map((task) => {
        const { repository } = task.reference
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
                  setPendingProjectIssue({
                    projectId,
                    repository,
                    iid: task.iid,
                    goalId: task.reference.goalId,
                    version: plan.version,
                    cycleId: plan.cycleId,
                    associationKey: project.associationKey,
                    revision: project.revision
                  })
                  onLink(repository)
                  return
                }
                cancelProjectIssue(projectId)
                startProjectIssue(projectId, plan, task, repo.id, onOpen)
              }}
            >
              {repo ? '开工或打开' : '关联后开工或打开'}
            </Button>
          </div>
        )
      })}
      {issues && issues.length > 5 && (
        <Button
          size="sm"
          variant="ghost"
          aria-expanded={expanded}
          onClick={() => setExpanded((v) => !v)}
        >
          {expanded ? '收起任务' : `展开其余 ${issues.length - 5} 条任务`}
        </Button>
      )}
    </section>
  )
}
