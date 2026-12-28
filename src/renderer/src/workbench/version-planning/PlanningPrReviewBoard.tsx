import { useMemo, useRef } from 'react'
import type { PlanningMaterialDiff } from '../../../../shared/workbench/cycle-material-diff'
import type { PlanningMaterial } from '../../../../shared/workbench/version-material'
import { BoardLines } from '../board-ui'
import type { SendActionWrap } from '../plan-send-menu'
import { nativeTaskPort } from '../native-task-port'
import {
  CycleReviewDiffProvider,
  diffCardClass,
  ReviewDiffBadge,
  ReviewFieldDelta
} from '../version-cycle/cycle-review-diff-context'
import type { VersionMembership } from '../version-cycle/use-version-membership'
import { PlanningGoals } from './PlanningGoals'
import { PlanningMinutesSection } from './PlanningMinutesSection'
import { PlanningJourneyNav } from './PlanningSections'
import { useJourneySpy } from './use-journey-spy'
import type { usePlanMetrics } from './use-plan-metrics'
import './version-planning.css'

const noopSend: SendActionWrap = (_prompt, _label, trigger) => trigger
const noopEdit = (_next: PlanningMaterial) => {}
const noop = () => {}
const noopAsync = async () => {}
const emptyNumbers = (): number[] => []

const EMPTY_MEMBERSHIP: VersionMembership = {
  references: null,
  busy: false,
  error: null,
  refresh: noopAsync
}

const EMPTY_METRICS: ReturnType<typeof usePlanMetrics> = {
  catalog: null,
  values: {},
  readings: [],
  error: null,
  reloadCatalog: noopAsync,
  refresh: noopAsync
}

/**
 * Renders a planning PR directly through the real PlanningBoard layout and
 * components (`PlanningJourneyNav`, `PlanningGoals`, `PlanningMinutesSection`),
 * overlaid with lightweight diff badges and previous-value markers via context.
 */
export function PlanningPrReviewBoard({
  diff,
  changedOnly
}: {
  diff: PlanningMaterialDiff
  changedOnly: boolean
}) {
  const spy = useJourneySpy()
  const contentRef = useRef<HTMLDivElement>(null)
  const taskPort = useMemo(() => nativeTaskPort(), [])
  const plan = diff.head
  const showSummary =
    !changedOnly ||
    diff.timeWindow.status !== 'unchanged' ||
    diff.progress.status !== 'unchanged' ||
    diff.risks.status !== 'unchanged'
  const hasSummaryContent = Boolean(
    diff.timeWindow.after ||
    diff.timeWindow.before ||
    diff.progress.after ||
    diff.progress.before ||
    diff.risks.after ||
    diff.risks.before
  )

  return (
    <CycleReviewDiffProvider value={{ diff, changedOnly }}>
      <div className="vp-board">
        <div className="vp-body">
          <PlanningJourneyNav active={spy.activeSection} onNavigate={spy.navigate} />
          <div
            className="vp-content"
            ref={contentRef}
            onScroll={() => spy.onPaneScroll(contentRef.current)}
            onFocusCapture={spy.clearNavigation}
            onWheel={spy.clearNavigation}
            onPointerDown={spy.clearNavigation}
            onTouchStart={spy.clearNavigation}
            onKeyDown={spy.onKeyDown}
          >
            {showSummary && hasSummaryContent ? (
              <section id="context" ref={spy.sectionRefs.context} aria-label="计划准备">
                <div className="g3-section-title">
                  <h2>
                    计划准备
                    <small>{plan.version}</small>
                  </h2>
                </div>
                <div className="cpr-summary-card">
                  {(diff.timeWindow.after || diff.timeWindow.before) && (
                    <div className={`cpr-summary-row${diffCardClass(diff.timeWindow.status)}`}>
                      <div className="cpr-summary-label">
                        <span>时间窗口</span>
                        <ReviewDiffBadge status={diff.timeWindow.status} />
                      </div>
                      <div className="cpr-summary-value">
                        <ReviewFieldDelta field={diff.timeWindow} />
                        <BoardLines text={diff.timeWindow.after ?? diff.timeWindow.before ?? ''} />
                      </div>
                    </div>
                  )}
                  {(diff.progress.after || diff.progress.before) && (
                    <div className={`cpr-summary-row${diffCardClass(diff.progress.status)}`}>
                      <div className="cpr-summary-label">
                        <span>前期进展</span>
                        <ReviewDiffBadge status={diff.progress.status} />
                      </div>
                      <div className="cpr-summary-value">
                        <ReviewFieldDelta field={diff.progress} />
                        <BoardLines text={diff.progress.after ?? diff.progress.before ?? ''} />
                      </div>
                    </div>
                  )}
                  {(diff.risks.after || diff.risks.before) && (
                    <div className={`cpr-summary-row${diffCardClass(diff.risks.status)}`}>
                      <div className="cpr-summary-label">
                        <span>风险与依赖</span>
                        <ReviewDiffBadge status={diff.risks.status} />
                      </div>
                      <div className="cpr-summary-value">
                        <ReviewFieldDelta field={diff.risks} />
                        <BoardLines text={diff.risks.after ?? diff.risks.before ?? ''} />
                      </div>
                    </div>
                  )}
                </div>
              </section>
            ) : null}

            <PlanningGoals
              plan={plan}
              disabled={true}
              edit={noopEdit}
              metrics={EMPTY_METRICS}
              prepare={noop}
              sectionRef={spy.sectionRefs.goals}
              scope={null}
              taskPort={taskPort}
              onTask={noopAsync}
              onRemoveGoal={noop}
              onSendAction={noopSend}
              numbersFor={emptyNumbers}
              onOpenAnnotationPanel={noop}
              membership={EMPTY_MEMBERSHIP}
            />

            <PlanningMinutesSection
              plan={plan}
              disabled={true}
              edit={noopEdit}
              onSendAction={noopSend}
              sectionRef={spy.sectionRefs.minutes}
            />
          </div>
        </div>
      </div>
    </CycleReviewDiffProvider>
  )
}
