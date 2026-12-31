import { ErrorDetails } from '../error-feedback'
import { ChevronDown, ChevronRight, RefreshCw } from 'lucide-react'
import { useState, type Ref } from 'react'
import type {
  AcceptanceMaterial,
  PlanningMaterial
} from '../../../../shared/workbench/version-material'
import type { AnnotationMatch } from '../annotations/types'
import { BoardIconButton } from '../board-ui'
import { goalCardViewKey } from '../cycle-view-state'
import type { CycleScope, CycleTaskRead, CycleTaskSnapshot, TaskPort } from '../version-cycle/ports'
import { useCycleTaskReads } from '../version-cycle/use-cycle-task-reads'
import { UnclassifiedIssues } from '../version-cycle/UnclassifiedIssues'
import type { VersionMembership } from '../version-cycle/use-version-membership'
import { useAcceptanceReviewDiff } from '../version-cycle/cycle-review-diff-context'
import { AcceptanceGoalRow } from './AcceptanceGoalRow'

/**
 * Showcase goals come from the fixed plan. Each goal has one human decision;
 * Issue counts remain provider facts and never infer goal attainment.
 */
export function AcceptanceGoalRows({
  plan,
  document,
  disabled,
  scope,
  taskPort,
  onGoalChange,
  onTask,
  onSnapshot,
  membership,
  numbersFor,
  onOpenAnnotationPanel,
  sectionRef
}: {
  plan: PlanningMaterial
  document: AcceptanceMaterial
  disabled: boolean
  scope: CycleScope
  taskPort: TaskPort
  onGoalChange(next: AcceptanceMaterial, goalId: string, recordEvidence?: boolean): void
  onTask(task: CycleTaskSnapshot): Promise<void>
  /** Feeds the material task snapshot the human verdict's ledger revision cites. */
  onSnapshot(reads: CycleTaskRead[]): void
  membership: VersionMembership
  numbersFor(match: AnnotationMatch): number[]
  onOpenAnnotationPanel(): void
  sectionRef: Ref<HTMLElement>
}) {
  const reviewDiff = useAcceptanceReviewDiff()
  const [expanded, setExpanded] = useState(Boolean(reviewDiff))
  const [expandedSignal, setExpandedSignal] = useState(0)
  const visibleGoals = (() => {
    if (!reviewDiff) {
      return plan.goals
    }
    const planById = new Map(plan.goals.map((goal) => [goal.goalId, goal]))
    const resultStatus = new Map(reviewDiff.diff.results.map((item) => [item.goalId, item.status]))
    const combined = [...plan.goals]
    for (const item of reviewDiff.diff.results) {
      if (!planById.has(item.goalId)) {
        combined.push({ goalId: item.goalId, title: item.goalId, metricTargets: [] })
      }
    }
    return reviewDiff.changedOnly
      ? combined.filter((goal) => {
          const status = resultStatus.get(goal.goalId)
          return status && status !== 'unchanged'
        })
      : combined
  })()
  // Issue 读数走两屏共享的渲染进程快照缓存（use-cycle-task-reads，#432）：切屏/
  // 重挂载立即回显上次读数、后台静默重读，不再整列闪「状态未知」；「刷新 Issue」
  // 强制重读，转圈即缓存条目 busy。快照仍随每次读取落地更新（新读数即新证据），
  // 缓存回显不喂快照；保存快照改文档也不会重触发读取（effect 只认序列化 key，
  // 旧 tasksRef/referenceKeyRef 守卫随机制结构化消失）。
  const {
    reads,
    error: readError,
    busy: readsBusy,
    refresh: refreshIssues
  } = useCycleTaskReads({
    scope,
    tasks: membership.references ?? undefined,
    taskPort,
    onFreshReads: onSnapshot
  })
  const refreshing = membership.busy || readsBusy
  const error = membership.error ?? readError

  const readsByReference = reads
    ? new Map(
        reads.map((item) => [
          `${item.reference.provider}:${item.reference.repository}:${item.reference.number}`,
          item
        ])
      )
    : null

  return (
    <section id="showcase" ref={sectionRef} aria-label="Showcase">
      <div className="acc-section-title">
        <h2>Showcase {plan.goals.length === 0 && <small>暂无目标</small>}</h2>
        <div className="acc-title-actions">
          {!reviewDiff && (
            <BoardIconButton
              label={refreshing ? '正在刷新 Issue' : '刷新 Issue'}
              disabled={refreshing}
              onClick={() => {
                void membership.refresh().then(() => refreshIssues())
              }}
            >
              <RefreshCw
                size={15}
                aria-hidden="true"
                className={refreshing ? 'is-spinning' : undefined}
              />
            </BoardIconButton>
          )}
          {!reviewDiff && error && (
            <ErrorDetails
              className="acc-muted"
              summary="Issue 状态未知 · 查看详情"
              detail={error}
            />
          )}
          {visibleGoals.length > 0 && (
            <BoardIconButton
              label={expanded ? '全部收起' : '全部展开'}
              onClick={() => {
                setExpanded(!expanded)
                setExpandedSignal((value) => value + 1)
              }}
            >
              {expanded ? (
                <ChevronDown size={16} aria-hidden="true" />
              ) : (
                <ChevronRight size={16} aria-hidden="true" />
              )}
            </BoardIconButton>
          )}
        </div>
      </div>
      <fieldset disabled={disabled} className="acc-goal-fieldset">
        <div className="acc-goal-list">
          {visibleGoals.map((goal, index) => (
            <AcceptanceGoalRow
              key={goal.goalId}
              goal={goal}
              index={index}
              plan={plan}
              document={document}
              disabled={disabled}
              issueMembershipKnown={Boolean(membership.references)}
              relatedTasks={
                membership.references?.filter((task) => task.goalId === goal.goalId) ?? []
              }
              reads={readsByReference}
              onTask={onTask}
              onGoalChange={onGoalChange}
              numbersFor={numbersFor}
              onOpenAnnotationPanel={onOpenAnnotationPanel}
              expanded={expanded}
              expandedSignal={expandedSignal}
              viewStateKey={
                reviewDiff ? undefined : goalCardViewKey(scope, plan.version, goal.goalId)
              }
            />
          ))}
        </div>
      </fieldset>
      {!reviewDiff && (
        <UnclassifiedIssues
          rows={membership.references?.filter((task) => !task.goalId) ?? []}
          reads={readsByReference}
          version={plan.version}
          onTask={onTask}
        />
      )}
    </section>
  )
}
