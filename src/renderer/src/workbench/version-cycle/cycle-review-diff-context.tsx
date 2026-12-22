import React, { createContext, useContext } from 'react'
import type {
  AcceptanceMaterialDiff,
  DiffStatus,
  FieldDiff,
  PlanningMaterialDiff
} from '../../../../shared/workbench/cycle-material-diff'
import { BoardLines } from '../board-ui'

export type CycleReviewDiffContextValue = {
  diff: PlanningMaterialDiff | AcceptanceMaterialDiff
  changedOnly: boolean
}

const CycleReviewDiffContext = createContext<CycleReviewDiffContextValue | null>(null)

export function CycleReviewDiffProvider({
  value,
  children
}: {
  value: CycleReviewDiffContextValue | null
  children: React.ReactNode
}): React.JSX.Element {
  return <CycleReviewDiffContext.Provider value={value}>{children}</CycleReviewDiffContext.Provider>
}

export function useCycleReviewDiff(): CycleReviewDiffContextValue | null {
  return useContext(CycleReviewDiffContext)
}

export function usePlanningReviewDiff(): {
  diff: PlanningMaterialDiff
  changedOnly: boolean
} | null {
  const ctx = useContext(CycleReviewDiffContext)
  if (!ctx || ctx.diff.kind !== 'plan') {
    return null
  }
  return { diff: ctx.diff, changedOnly: ctx.changedOnly }
}

export function useAcceptanceReviewDiff(): {
  diff: AcceptanceMaterialDiff
  changedOnly: boolean
} | null {
  const ctx = useContext(CycleReviewDiffContext)
  if (!ctx || ctx.diff.kind !== 'acceptance') {
    return null
  }
  return { diff: ctx.diff, changedOnly: ctx.changedOnly }
}

const DIFF_LABELS: Record<DiffStatus, string> = {
  added: '新增',
  modified: '已修改',
  removed: '已删除',
  unchanged: ''
}

export function diffCardClass(status?: DiffStatus | null): string {
  if (!status || status === 'unchanged') {
    return ''
  }
  return ` cpr-diff-${status}`
}

export function ReviewDiffBadge({
  status
}: {
  status?: DiffStatus | null
}): React.JSX.Element | null {
  if (!status || status === 'unchanged') {
    return null
  }
  return <span className={`cpr-diff-badge cpr-diff-badge--${status}`}>{DIFF_LABELS[status]}</span>
}

export function ReviewFieldDelta({
  field,
  label
}: {
  field?: FieldDiff<string> | null
  label?: string
}): React.JSX.Element | null {
  if (!field || field.status !== 'modified' || !field.before) {
    return null
  }
  return (
    <div className="cpr-before-inline">
      {label ? <span className="cpr-before-label">{label}</span> : null}
      <BoardLines text={field.before} />
    </div>
  )
}
