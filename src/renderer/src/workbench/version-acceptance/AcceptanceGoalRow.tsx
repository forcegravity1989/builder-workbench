import { ErrorDetails } from '../error-feedback'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type {
  AcceptanceMaterial,
  PlanningMaterial,
  VersionGoal,
  VersionTaskReference
} from '../../../../shared/workbench/version-material'
import { annotationAttributes, type AnnotationMatch } from '../annotations/types'
import { BoardLines } from '../board-ui'
import { readGoalCardExpanded, writeGoalCardExpanded } from '../cycle-view-state'
import type { CycleTaskRead, CycleTaskSnapshot } from '../version-cycle/ports'
import { recordHumanDecision } from './acceptance-decision'
import { emptyGoalResult, upsertGoalResult, type GoalResult } from './acceptance-model'
import {
  issueKey,
  issueMarkFor,
  issueNoteKeyFor,
  issueReadState,
  updateIssueCarry,
  updateIssueNote
} from './acceptance-issue-annotations'
import { AcceptanceAnnotationBadge } from './AcceptanceAnnotationBadge'
import { AcceptanceGoalTasks, type AcceptanceIssueRow } from './AcceptanceGoalTasks'
import {
  diffCardClass,
  ReviewDiffBadge,
  ReviewFieldDelta,
  useAcceptanceReviewDiff
} from '../version-cycle/cycle-review-diff-context'

/** The decision records who judged, not which person typed — same fixed source as v9.5. */
const DECISION_SOURCE = '验收界面人工确认'

export function AcceptanceGoalRow({
  goal,
  index,
  plan,
  document,
  disabled,
  relatedTasks,
  issueMembershipKnown,
  reads,
  onTask,
  onGoalChange,
  numbersFor,
  onOpenAnnotationPanel,
  expanded,
  expandedSignal,
  viewStateKey
}: {
  goal: VersionGoal
  index: number
  plan: PlanningMaterial
  document: AcceptanceMaterial
  disabled: boolean
  relatedTasks: VersionTaskReference[]
  issueMembershipKnown: boolean
  reads: Map<string, CycleTaskRead> | null
  onTask(task: CycleTaskSnapshot): Promise<void>
  onGoalChange(next: AcceptanceMaterial, goalId: string, recordEvidence?: boolean): void
  numbersFor(match: AnnotationMatch): number[]
  onOpenAnnotationPanel(): void
  expanded: boolean
  expandedSignal: number
  viewStateKey: string | undefined
}) {
  const goalNumber = `G${index + 1}`
  const goalId = goal.goalId
  const [open, setOpen] = useState(() => readGoalCardExpanded(viewStateKey, expanded))
  const [deciding, setDeciding] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const previousStateKey = useRef(viewStateKey)
  const previousExpanded = useRef(expanded)
  const previousExpandedSignal = useRef(expandedSignal)
  // The document the async decision was computed against; a poll or another
  // window editing mid-flight must not let a stale verdict overwrite it.
  const membershipKey = issueMembershipKnown ? JSON.stringify(relatedTasks) : null
  const latest = useRef({ document, membershipKey })
  latest.current = { document, membershipKey }

  useEffect(() => {
    const signalChanged = expandedSignal !== previousExpandedSignal.current
    const valueChanged = expanded !== previousExpanded.current
    if (viewStateKey !== previousStateKey.current) {
      setOpen(readGoalCardExpanded(viewStateKey, expanded))
    } else if (signalChanged || valueChanged) {
      setOpen(expanded)
      writeGoalCardExpanded(viewStateKey, expanded)
    }
    previousStateKey.current = viewStateKey
    previousExpanded.current = expanded
    previousExpandedSignal.current = expandedSignal
  }, [expanded, expandedSignal, viewStateKey])

  const reviewDiff = useAcceptanceReviewDiff()
  const resultDiff = reviewDiff?.diff.results.find((item) => item.goalId === goalId) ?? null
  const result =
    document.results.find((item) => item.goalId === goalId) ?? resultDiff?.before ?? undefined
  const outcome = result?.decision?.outcome
  const rows = new Map<string, AcceptanceIssueRow>()
  const remainingNotes = new Map(Object.entries(result?.issueNotes ?? {}))
  const counts = { open: 0, closed: 0, unknown: 0, carry: 0 }
  for (const reference of relatedTasks) {
    const read = reads?.get(issueKey(reference))
    const carry = Boolean(
      result && issueMarkFor(result, reference, relatedTasks, document.taskSnapshot)?.carry
    )
    const state = issueReadState(read)
    counts[state]++
    if (state === 'open' && carry) {
      counts.carry++
    }
    const noteKey =
      result && issueNoteKeyFor(result, reference, relatedTasks, document.taskSnapshot)
    if (noteKey) {
      remainingNotes.delete(noteKey)
    }
    rows.set(issueKey(reference), {
      note: (noteKey && result?.issueNotes?.[noteKey]) || '',
      carry
    })
  }

  const patchResult = (next: GoalResult) =>
    onGoalChange({ ...document, results: upsertGoalResult(document.results, next) }, goalId)

  async function decide(next: 'met' | 'not-met' | '') {
    if (disabled || deciding || next === (outcome ?? '')) {
      return
    }
    setDeciding(true)
    try {
      if (!next) {
        const cleared = (result ?? emptyGoalResult(goalId)).decision
          ? { ...(result ?? emptyGoalResult(goalId)), decision: undefined }
          : (result ?? emptyGoalResult(goalId))
        patchResult(cleared)
        setError(null)
        return
      }
      const source = document
      const updated = await recordHumanDecision({
        document: source,
        plan,
        goalId,
        references: issueMembershipKnown ? relatedTasks : null,
        reads: relatedTasks.flatMap((reference) => {
          const read = reads?.get(issueKey(reference))
          return read ? [read] : []
        }),
        outcome: next,
        source: DECISION_SOURCE,
        reason: source.results.find((item) => item.goalId === goalId)?.note ?? '',
        recordedAt: new Date().toISOString()
      })
      if (latest.current.document !== source || latest.current.membershipKey !== membershipKey) {
        throw new Error('记录结论期间材料已变化，请核对后重新确认。')
      }
      onGoalChange(updated, goalId, true)
      setError(null)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      setDeciding(false)
    }
  }

  const headNumbers = numbersFor({ kinds: ['goal'], goalId })
  return (
    <article
      className={`acc-goal${open ? ' open' : ''}${outcome === 'not-met' ? ' unmet' : ''}${diffCardClass(resultDiff?.status)}`}
      id={`goal-${goalId}`}
      data-goal-id={goalId}
      data-diff-status={resultDiff?.status}
    >
      {/* 批注捕获挂在目标整头与验收标准块两处（验收标准自 #426 验收会决议参与
          批注，与计划屏对齐）；整卡不挂——「下一步」textarea 是人工输入件，
          不是评审对象，spec 维持排除。 */}
      <div
        className="acc-goal-head"
        {...annotationAttributes({ kind: 'goal', goalId, label: `${goalNumber} 目标` })}
      >
        <button
          type="button"
          className="acc-goal-toggle"
          aria-expanded={open}
          aria-label={`${open ? '收起' : '展开'} ${goalNumber}`}
          onClick={() => {
            const next = !open
            setOpen(next)
            writeGoalCardExpanded(viewStateKey, next)
          }}
        >
          {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
          <span className="acc-goal-id">{goalNumber}</span>
          <strong className={resultDiff?.status === 'removed' ? 'cpr-strike' : undefined}>
            {goal.title || '待明确目标'}
          </strong>
        </button>
        <ReviewDiffBadge status={resultDiff?.status} />
        <AcceptanceAnnotationBadge
          numbers={headNumbers}
          label={`${goalNumber} 目标`}
          onOpenPanel={onOpenAnnotationPanel}
        />
        {!reviewDiff && (
          <span className="acc-goal-count" title="遗留是未关闭 Issue 中人工标记的部分">
            {issueMembershipKnown ? (
              <>
                未关闭 {counts.open} · 遗留 {counts.carry} · 已关闭 {counts.closed}
                {counts.unknown > 0 && <> · 未知 {counts.unknown}</>}
              </>
            ) : (
              'Issue 数未知'
            )}
          </span>
        )}
        <span className="acc-verdict">
          <select
            className={`acc-verdict-select${outcome === 'met' ? ' met' : outcome === 'not-met' ? ' unmet' : ''}`}
            aria-label={`${goalNumber} 验收结论`}
            disabled={disabled || deciding}
            title="由人核对实物后判定；选择未判定可清除结论"
            value={outcome ?? ''}
            onChange={(event) => void decide(event.target.value as 'met' | 'not-met' | '')}
          >
            <option value="">未判定</option>
            <option value="met">达成</option>
            <option value="not-met">不达成</option>
          </select>
        </span>
      </div>
      {error && (
        <ErrorDetails
          className="acc-error"
          summary="目标验收记录未更新 · 查看详情"
          detail={error}
        />
      )}
      {!open && (
        <div className="acc-goal-meta">
          <span>{goal.owner || '负责人待明确'}</span>
        </div>
      )}
      {open && (
        <div className="acc-goal-body">
          <div className="acc-goal-meta">
            <span>{goal.owner || '负责人待明确'}</span>
          </div>
          {resultDiff?.status === 'modified' && (
            <ReviewFieldDelta field={resultDiff.fields.decision} label="原结论" />
          )}
          {goal.acceptance ? (
            <div
              className="acc-acceptance"
              {...annotationAttributes({
                kind: 'acceptance',
                goalId,
                label: `${goalNumber} · 验收标准`
              })}
            >
              <h3>
                验收标准 <small>只读自计划</small>
                <AcceptanceAnnotationBadge
                  numbers={numbersFor({ kinds: ['acceptance'], goalId })}
                  label={`${goalNumber} · 验收标准`}
                  onOpenPanel={onOpenAnnotationPanel}
                />
              </h3>
              <BoardLines text={goal.acceptance} />
            </div>
          ) : null}
          {reviewDiff && result?.note ? (
            <div className="acc-acceptance">
              <h3>
                评审备注
                {resultDiff?.status === 'modified' && (
                  <ReviewDiffBadge status={resultDiff.fields.note.status} />
                )}
              </h3>
              {resultDiff?.status === 'modified' && (
                <ReviewFieldDelta field={resultDiff.fields.note} />
              )}
              <BoardLines text={result.note} />
            </div>
          ) : null}
          {!reviewDiff && (
            <>
              <div className="acc-task-head">
                <h3>
                  关联 Issue <span>{issueMembershipKnown ? relatedTasks.length : '未知'}</span>
                </h3>
              </div>
              {Array.from(
                remainingNotes,
                ([id, text]) =>
                  text && (
                    <p key={id}>
                      未对应的 Issue 备注 · {id}　{text}
                    </p>
                  )
              )}
              {issueMembershipKnown && (
                <AcceptanceGoalTasks
                  goal={goal}
                  goalNumber={goalNumber}
                  relatedTasks={relatedTasks}
                  reads={reads}
                  rows={rows}
                  disabled={disabled}
                  onTask={onTask}
                  onNote={(reference, note) => {
                    const base = result ?? emptyGoalResult(goalId)
                    patchResult({
                      ...base,
                      issueNotes: updateIssueNote(
                        base,
                        reference,
                        relatedTasks,
                        note,
                        document.taskSnapshot
                      )
                    })
                  }}
                  onCarry={(reference, carry) => {
                    const base = result ?? emptyGoalResult(goalId)
                    patchResult({
                      ...base,
                      issueMarks: updateIssueCarry(
                        base,
                        reference,
                        relatedTasks,
                        carry,
                        document.taskSnapshot
                      )
                    })
                  }}
                  numbersFor={numbersFor}
                  onOpenAnnotationPanel={onOpenAnnotationPanel}
                />
              )}
            </>
          )}
          {(outcome === 'not-met' || (reviewDiff && result?.nextStep)) && (
            <label className="acc-field">
              <span>
                {goalNumber} 下一步
                {resultDiff?.status === 'modified' && (
                  <ReviewDiffBadge status={resultDiff.fields.nextStep.status} />
                )}
              </span>
              {resultDiff?.status === 'modified' && (
                <ReviewFieldDelta field={resultDiff.fields.nextStep} />
              )}
              <textarea
                rows={2}
                aria-label={`${goalNumber} 下一步`}
                placeholder="本版补齐、带入下版或停止，并说明安排"
                value={result?.nextStep ?? ''}
                disabled={disabled}
                onChange={(event) => {
                  const base = result ?? emptyGoalResult(goalId)
                  patchResult({ ...base, nextStep: event.target.value })
                }}
              />
            </label>
          )}
        </div>
      )}
    </article>
  )
}
