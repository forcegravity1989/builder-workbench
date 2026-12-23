import type { ReactNode } from 'react'
import { ErrorDetails } from '../error-feedback'
import { ArrowUpRight } from 'lucide-react'
import type {
  VersionGoal,
  VersionTaskReference
} from '../../../../shared/workbench/version-material'
import { annotationAttributes, type AnnotationMatch } from '../annotations/types'
import { AnnotationMarkers } from '../annotations/annotation-markers'
import { BoardIconButton } from '../board-ui'
import { openIssueWorkspaceOrStart } from '../issue-start-action'
import { useManagedProject } from '../ManagedProjectContext'
import { startOrLinkProjectIssue } from '../shared-project-issue-return'
import type { CycleTaskRead, CycleTaskSnapshot } from '../version-cycle/ports'

/**
 * Bug/Feature badge derivation per the issue-state spec labels: an exact
 * bug/缺陷 label marks Bug; anything else (including no classification label)
 * shows Feature (2026-10-21 user decision, replacing the plan screen's former
 * "no label = unclassified" grouping). Rows without a ready task read show no
 * badge at all — unknown labels never impersonate Feature.
 */
function taskKind(labels: string[] | undefined): 'Bug' | 'Feature' {
  return (labels ?? []).some((label) => /^(bug|缺陷)$/i.test(String(label).trim()))
    ? 'Bug'
    : 'Feature'
}

function readableTaskState(state: string): string {
  switch (state.trim().toLowerCase()) {
    case 'open':
    case 'opened':
      return '开放'
    case 'in_progress':
    case 'in-progress':
      return '进行中'
    case 'closed':
    case 'merged':
      return '已关闭'
    default:
      return '状态未知'
  }
}

/** Flat Issue rows under one goal: title → native detail, kind badge, state, annotation markers, and the start arrow (G2 permanent hookup: unified Start/Open resolver, falling back to native detail when unresolvable). */
export function PlanningGoalTasks({
  goal,
  goalNumber,
  relatedTasks,
  reads,
  version,
  onTask,
  numbersFor,
  onOpenAnnotationPanel
}: {
  goal: VersionGoal
  goalNumber: string
  relatedTasks: VersionTaskReference[]
  reads: Map<string, CycleTaskRead> | null
  /** 本版版本（计划材料正本）；null 时开工箭头回落原生详情，不猜版本。 */
  version: string | null
  onTask(task: CycleTaskSnapshot): Promise<void>
  numbersFor(match: AnnotationMatch): number[]
  onOpenAnnotationPanel(): void
}) {
  const project = useManagedProject()
  if (!relatedTasks.length) {
    return (
      <div className="g3-tasks">
        <p className="g3-empty">与计划助手核对已有 Issue，再按验收标准拆解。</p>
      </div>
    )
  }
  return (
    <div className="g3-tasks">
      {relatedTasks.map((reference) => {
        const key = `${reference.provider}:${reference.repository}:${reference.number}`
        const repository = project ? reference.repository : undefined
        const label = `${goalNumber} · ${repository ? `${repository} ` : ''}#${reference.number}`
        const markers = (
          <AnnotationMarkers
            numbers={numbersFor({
              kinds: ['issue'],
              goalId: goal.goalId,
              repository,
              issueNumber: reference.number
            })}
            label={label}
            onOpenPanel={onOpenAnnotationPanel}
          />
        )
        const attributes = annotationAttributes({
          kind: 'issue',
          goalId: goal.goalId,
          repository,
          issueNumber: reference.number,
          label
        })
        const read = reads?.get(key)
        if (read?.kind !== 'ready') {
          // Unknown iron rule: no labels read → no badge, no fake state, no
          // detail entry point — just the honest reference number.
          return (
            <div className="g3-task" key={key} {...attributes}>
              <span className="g3-task-static">
                <span className="g3-id">#{reference.number}</span>
                {repository && (
                  <span className="truncate" title={repository}>
                    {repository}
                  </span>
                )}
              </span>
              {read?.kind === 'unavailable' ? (
                <ErrorDetails className="g3-task-state" summary="状态未知" detail={read.error} />
              ) : (
                <span className="g3-task-state">状态未知</span>
              )}
              {markers}
            </div>
          )
        }
        const task = read.task

        return (
          <PlanningTaskRow
            key={key}
            task={task}
            markers={markers}
            attributes={attributes}
            context={repository}
            onOpen={() => void onTask(task)}
            actionLabel={
              version && (reference.provider === 'github' || reference.provider === 'codehub')
                ? `开工 #${task.iid}：打开本版绑定工作区，没有则进入原生创建器`
                : `打开 #${task.iid} 原生任务详情`
            }
            onStart={() => {
              if (project) {
                startOrLinkProjectIssue(project.data.project, version, task)
                return
              }
              // G2 永久 hookup：同一统一 Start/Open 解析（唯一直开/多候选选择器/
              // 无则原生创建器预填）；解析面之外回落原生详情，不另造继续逻辑。
              if (!openIssueWorkspaceOrStart({ task, version })) {
                void onTask(task)
              }
            }}
          />
        )
      })}
    </div>
  )
}

export function PlanningTaskRow({
  task,
  markers,
  attributes,
  context,
  actionLabel,
  onOpen,
  onStart
}: {
  task: CycleTaskSnapshot
  markers?: ReactNode
  attributes?: ReturnType<typeof annotationAttributes>
  context?: string
  actionLabel: string
  onOpen: () => void
  onStart: () => void
}) {
  const kind = taskKind(task.labels)
  return (
    <div className="g3-task" {...attributes}>
      <button type="button" className="g3-task-link" onClick={onOpen}>
        <span className="g3-id">#{task.iid}</span>
        {context && (
          <span className="max-w-[42%] shrink-0 truncate text-muted-foreground" title={context}>
            {context}
          </span>
        )}
        {task.title.replace(/^【.*?】/, '') || '标题未读到'}
      </button>
      <span
        className={`g3-task-kind${kind === 'Bug' ? ' bug' : ''}`}
        title="按 issue-state 规范标签推导；无 Bug/缺陷 标签默认按 Feature 显示"
      >
        {kind}
      </span>
      <span className="g3-task-state">{readableTaskState(task.state)}</span>
      {markers}
      <BoardIconButton label={actionLabel} onClick={onStart}>
        <ArrowUpRight size={15} aria-hidden="true" />
      </BoardIconButton>
    </div>
  )
}
