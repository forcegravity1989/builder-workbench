import React from 'react'
import { Calendar, CheckCircle2, FileText, Globe, Target, User } from 'lucide-react'
import type {
  AcceptanceMaterialDiff,
  DiffStatus,
  FieldDiff,
  ListItemDiff,
  PlanningMaterialDiff
} from '../../../../shared/workbench/cycle-material-diff'
import type { PlanningMaterial } from '../../../../shared/workbench/version-material'
import { BoardLines } from '../board-ui'
import { DECISION_LABELS, goalOrdinal } from '../version-labels'

const DIFF_LABELS: Record<DiffStatus, string> = {
  added: '新增',
  modified: '已修改',
  removed: '已删除',
  unchanged: '未变更'
}

const ARTIFACT_KIND_LABELS: Record<string, string> = {
  delivery: '交付件',
  package: '安装包',
  verification: '验证报告',
  showcase: '演示报告'
}

function DiffBadge({ status }: { status: DiffStatus }): React.JSX.Element | null {
  if (status === 'unchanged') {
    return null
  }
  return <span className={`cpr-diff-badge cpr-diff-badge--${status}`}>{DIFF_LABELS[status]}</span>
}

function FieldDiffBlock({
  label,
  field,
  empty = '未填写',
  suppressOuterBadge = false
}: {
  label: string
  field: FieldDiff<string>
  empty?: string
  suppressOuterBadge?: boolean
}): React.JSX.Element | null {
  if (field.status === 'unchanged' && !field.after) {
    return null
  }
  const showFieldDiff = !suppressOuterBadge && field.status !== 'unchanged'
  return (
    <div className={`cpr-field cpr-field--${showFieldDiff ? field.status : 'unchanged'}`}>
      <div className="cpr-field-label">
        <span>{label}</span>
        {showFieldDiff ? <DiffBadge status={field.status} /> : null}
      </div>
      {showFieldDiff && field.status === 'modified' ? (
        <div className="cpr-field-compare">
          {field.before ? (
            <div className="cpr-val-before">
              <BoardLines text={field.before} />
            </div>
          ) : null}
          {field.after ? (
            <div className="cpr-val-after">
              <BoardLines text={field.after} />
            </div>
          ) : null}
        </div>
      ) : showFieldDiff && field.status === 'removed' ? (
        <div className="cpr-val-before">
          <BoardLines text={field.before ?? ''} empty={empty} />
        </div>
      ) : showFieldDiff && field.status === 'added' ? (
        <div className="cpr-val-after">
          <BoardLines text={field.after ?? ''} empty={empty} />
        </div>
      ) : (
        <div className="cpr-val-plain">
          <BoardLines text={field.after ?? field.before ?? ''} empty={empty} />
        </div>
      )}
    </div>
  )
}

function MinutesDiffSection({
  minutes,
  changedOnly
}: {
  minutes: PlanningMaterialDiff['minutes']
  changedOnly: boolean
}): React.JSX.Element | null {
  const visibleConsensus = changedOnly
    ? minutes.consensus.filter((item) => item.status !== 'unchanged')
    : minutes.consensus
  const visibleFollowups = changedOnly
    ? minutes.followups.filter((item) => item.status !== 'unchanged')
    : minutes.followups
  if (
    changedOnly &&
    minutes.status === 'unchanged' &&
    visibleConsensus.length === 0 &&
    visibleFollowups.length === 0
  ) {
    return null
  }
  if (
    minutes.confirmed.after === null &&
    minutes.confirmed.before === null &&
    visibleConsensus.length === 0 &&
    visibleFollowups.length === 0
  ) {
    return null
  }
  return (
    <section className={`cpr-card cpr-card--${minutes.status}`}>
      <header className="cpr-card-head">
        <h3>
          <FileText size={14} aria-hidden="true" />
          会议纪要
        </h3>
        <div className="cpr-card-badges">
          {minutes.confirmed.after !== null ? (
            <span className="cpr-meta-pill">{minutes.confirmed.after ? '人已确认' : '未确认'}</span>
          ) : null}
          <DiffBadge status={minutes.status} />
        </div>
      </header>
      {visibleConsensus.length > 0 ? (
        <div className="cpr-list-group">
          <h4>共识</h4>
          <DiffList items={visibleConsensus} />
        </div>
      ) : null}
      {visibleFollowups.length > 0 ? (
        <div className="cpr-list-group">
          <h4>遗留跟进</h4>
          <DiffList items={visibleFollowups} />
        </div>
      ) : null}
    </section>
  )
}

function DiffList({ items }: { items: ListItemDiff[] }): React.JSX.Element {
  return (
    <ul className="cpr-diff-list">
      {items.map((item) => (
        <li key={item.key} className={`cpr-diff-list-item cpr-diff-list-item--${item.status}`}>
          {item.status === 'modified' ? (
            <>
              <span className="cpr-inline-before">{item.before}</span>
              <span className="cpr-inline-after">{item.after}</span>
            </>
          ) : item.status === 'removed' ? (
            <span className="cpr-inline-before">{item.before}</span>
          ) : (
            <span>{item.after}</span>
          )}
          <DiffBadge status={item.status} />
        </li>
      ))}
    </ul>
  )
}

export function CyclePrReviewDiffBody({
  diff,
  companionPlan,
  changedOnly
}: {
  diff: PlanningMaterialDiff | AcceptanceMaterialDiff
  companionPlan: PlanningMaterial | null
  changedOnly: boolean
}): React.JSX.Element {
  if (diff.kind === 'plan') {
    const visibleGoals = changedOnly
      ? diff.goals.filter((goal) => goal.status !== 'unchanged')
      : diff.goals
    const showOverview =
      !changedOnly ||
      diff.timeWindow.status !== 'unchanged' ||
      diff.progress.status !== 'unchanged' ||
      diff.risks.status !== 'unchanged'
    return (
      <div className="cpr-sections">
        {showOverview &&
        (diff.timeWindow.after ||
          diff.timeWindow.before ||
          diff.progress.after ||
          diff.progress.before ||
          diff.risks.after ||
          diff.risks.before) ? (
          <section className="cpr-card">
            <header className="cpr-card-head">
              <h3>
                <Calendar size={14} aria-hidden="true" />
                版本概览
              </h3>
            </header>
            <FieldDiffBlock label="时间窗口" field={diff.timeWindow} />
            <FieldDiffBlock label="前期进展" field={diff.progress} />
            <FieldDiffBlock label="风险与依赖" field={diff.risks} />
          </section>
        ) : null}

        <section className="cpr-group">
          <div className="cpr-group-head">
            <h3>
              <Target size={14} aria-hidden="true" />
              版本目标（{visibleGoals.length}）
            </h3>
          </div>
          {visibleGoals.length === 0 ? (
            <div className="cpr-empty">无变更目标</div>
          ) : (
            visibleGoals.map((goalDiff, index) => {
              const titleText = goalDiff.after?.title || goalDiff.before?.title || '待明确目标'
              const ownerText = goalDiff.after?.owner || goalDiff.before?.owner || ''
              const deadlineText = goalDiff.after?.deadline || goalDiff.before?.deadline || ''
              return (
                <article
                  key={goalDiff.goalId}
                  className={`cpr-card cpr-card--${goalDiff.status}`}
                  data-diff-status={goalDiff.status}
                >
                  <header className="cpr-card-head">
                    <div className="cpr-goal-title-row">
                      <span className="cpr-ordinal">{goalOrdinal(index)}</span>
                      <h4 className={goalDiff.status === 'removed' ? 'cpr-strike' : undefined}>
                        {titleText}
                      </h4>
                    </div>
                    <div className="cpr-card-badges">
                      {ownerText ? (
                        <span className="cpr-meta-pill">
                          <User size={11} aria-hidden="true" />
                          {ownerText}
                        </span>
                      ) : null}
                      {deadlineText ? (
                        <span className="cpr-meta-pill">
                          <Calendar size={11} aria-hidden="true" />
                          {deadlineText}
                        </span>
                      ) : null}
                      <DiffBadge status={goalDiff.status} />
                    </div>
                  </header>
                  {goalDiff.fields.title.status === 'modified' ? (
                    <FieldDiffBlock label="目标名称" field={goalDiff.fields.title} />
                  ) : null}
                  {goalDiff.fields.owner.status === 'modified' ? (
                    <FieldDiffBlock label="负责人" field={goalDiff.fields.owner} />
                  ) : null}
                  {goalDiff.fields.deadline.status === 'modified' ? (
                    <FieldDiffBlock label="截止日期" field={goalDiff.fields.deadline} />
                  ) : null}
                  <FieldDiffBlock
                    label="验收标准"
                    field={goalDiff.fields.acceptance}
                    suppressOuterBadge={
                      goalDiff.status === 'added' || goalDiff.status === 'removed'
                    }
                  />
                  <FieldDiffBlock
                    label="交付约定"
                    field={goalDiff.fields.deliverable}
                    suppressOuterBadge={
                      goalDiff.status === 'added' || goalDiff.status === 'removed'
                    }
                  />
                  <FieldDiffBlock
                    label="指标承诺"
                    field={goalDiff.fields.metricTargets}
                    suppressOuterBadge={
                      goalDiff.status === 'added' || goalDiff.status === 'removed'
                    }
                  />
                </article>
              )
            })
          )}
        </section>

        <MinutesDiffSection minutes={diff.minutes} changedOnly={changedOnly} />
      </div>
    )
  }

  // Acceptance PR diff view
  const planGoalMap = new Map((companionPlan?.goals ?? []).map((goal) => [goal.goalId, goal]))
  const visibleArtifacts = changedOnly
    ? diff.artifacts.filter((item) => item.status !== 'unchanged')
    : diff.artifacts
  const visibleResults = changedOnly
    ? diff.results.filter((item) => item.status !== 'unchanged')
    : diff.results
  const showPrep =
    !changedOnly ||
    diff.planRef.status !== 'unchanged' ||
    diff.demoEnv.status !== 'unchanged' ||
    visibleArtifacts.length > 0

  return (
    <div className="cpr-sections">
      {showPrep ? (
        <section className="cpr-card">
          <header className="cpr-card-head">
            <h3>
              <Globe size={14} aria-hidden="true" />
              验收准备
            </h3>
          </header>
          <FieldDiffBlock label="计划依据" field={diff.planRef} />
          <FieldDiffBlock label="演示环境" field={diff.demoEnv} />
          {visibleArtifacts.length > 0 ? (
            <div className="cpr-list-group">
              <h4>准备资料</h4>
              <ul className="cpr-diff-list">
                {visibleArtifacts.map((item) => {
                  const doc = item.after ?? item.before
                  return (
                    <li
                      key={item.artifactId}
                      className={`cpr-diff-list-item cpr-diff-list-item--${item.status}`}
                    >
                      <span className={item.status === 'removed' ? 'cpr-strike' : undefined}>
                        {doc
                          ? `${ARTIFACT_KIND_LABELS[doc.kind] ?? doc.kind}：${doc.location}`
                          : item.artifactId}
                      </span>
                      <DiffBadge status={item.status} />
                    </li>
                  )
                })}
              </ul>
            </div>
          ) : null}
        </section>
      ) : null}

      <section className="cpr-group">
        <div className="cpr-group-head">
          <h3>
            <CheckCircle2 size={14} aria-hidden="true" />
            逐目标验收结论（{visibleResults.length}）
          </h3>
        </div>
        {visibleResults.length === 0 ? (
          <div className="cpr-empty">无变更验收结论</div>
        ) : (
          visibleResults.map((resultDiff, index) => {
            const planGoal = planGoalMap.get(resultDiff.goalId)
            const currentOutcome = resultDiff.after?.decision?.outcome
            const prevOutcome = resultDiff.before?.decision?.outcome
            return (
              <article
                key={resultDiff.goalId}
                className={`cpr-card cpr-card--${resultDiff.status}`}
                data-diff-status={resultDiff.status}
              >
                <header className="cpr-card-head">
                  <div className="cpr-goal-title-row">
                    <span className="cpr-ordinal">{goalOrdinal(index)}</span>
                    <h4 className={resultDiff.status === 'removed' ? 'cpr-strike' : undefined}>
                      {planGoal?.title || resultDiff.goalId}
                    </h4>
                  </div>
                  <div className="cpr-card-badges">
                    {currentOutcome ? (
                      <span className={`cpr-decision-pill cpr-decision-pill--${currentOutcome}`}>
                        {DECISION_LABELS[currentOutcome]}
                      </span>
                    ) : prevOutcome ? (
                      <span className="cpr-meta-pill cpr-strike">
                        {DECISION_LABELS[prevOutcome]}
                      </span>
                    ) : (
                      <span className="cpr-meta-pill">结论未记录</span>
                    )}
                    <DiffBadge status={resultDiff.status} />
                  </div>
                </header>
                {planGoal?.acceptance ? (
                  <div className="cpr-field cpr-field--unchanged">
                    <div className="cpr-field-label">
                      <span>验收标准</span>
                    </div>
                    <div className="cpr-val-plain">
                      <BoardLines text={planGoal.acceptance} />
                    </div>
                  </div>
                ) : null}
                {resultDiff.fields.decision.status === 'modified' ? (
                  <FieldDiffBlock label="结论变更" field={resultDiff.fields.decision} />
                ) : null}
                <FieldDiffBlock
                  label="指标读数"
                  field={resultDiff.fields.readings}
                  suppressOuterBadge={
                    resultDiff.status === 'added' || resultDiff.status === 'removed'
                  }
                />
                <FieldDiffBlock
                  label="进展"
                  field={resultDiff.fields.progress}
                  suppressOuterBadge={
                    resultDiff.status === 'added' || resultDiff.status === 'removed'
                  }
                />
                <FieldDiffBlock
                  label="评审备注"
                  field={resultDiff.fields.note}
                  suppressOuterBadge={
                    resultDiff.status === 'added' || resultDiff.status === 'removed'
                  }
                />
                <FieldDiffBlock
                  label="下一步"
                  field={resultDiff.fields.nextStep}
                  suppressOuterBadge={
                    resultDiff.status === 'added' || resultDiff.status === 'removed'
                  }
                />
              </article>
            )
          })
        )}
      </section>

      <MinutesDiffSection minutes={diff.minutes} changedOnly={changedOnly} />
    </div>
  )
}
