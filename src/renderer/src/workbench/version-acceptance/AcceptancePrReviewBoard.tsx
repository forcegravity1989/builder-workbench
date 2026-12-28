import { useMemo, useRef } from 'react'
import type { AcceptanceMaterialDiff } from '../../../../shared/workbench/cycle-material-diff'
import type { PackagePipelinePort } from '../../../../shared/workbench/package-pipeline'
import type {
  AcceptanceMaterial,
  PlanningMaterial
} from '../../../../shared/workbench/version-material'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'
import type { SendActionWrap } from '../plan-send-menu'
import { nativeTaskPort } from '../native-task-port'
import { CycleReviewDiffProvider } from '../version-cycle/cycle-review-diff-context'
import type { CycleScope } from '../version-cycle/ports'
import type { VersionMembership } from '../version-cycle/use-version-membership'
import { AcceptanceGoalRows } from './AcceptanceGoalRows'
import { AcceptanceMinutesSection } from './AcceptanceMinutesSection'
import { AcceptancePrepareSection } from './AcceptancePrepareSection'
import { AcceptanceJourneyNav } from './AcceptanceSections'
import { useAcceptanceJourneySpy } from './use-acceptance-journey-spy'
import './acceptance.css'

const noopSend: SendActionWrap = (_prompt, _label, trigger) => trigger
const noopEdit = (_next: AcceptanceMaterial) => {}
const noopGoalChange = (_next: AcceptanceMaterial, _goalId: string) => {}
const noop = () => {}
const noopAsync = async () => {}
const noopPrompt = async () => ''
const emptyNumbers = (): number[] => []

const EMPTY_MEMBERSHIP: VersionMembership = {
  references: null,
  busy: false,
  error: null,
  refresh: noopAsync
}

const NOOP_PACKAGES: PackagePipelinePort = {
  list: async (request) => ({ scope: request.scope, pipelines: [] }),
  latest: async () => null,
  download: async () => {
    throw new Error('PR 评审态不支持下载安装包')
  },
  launch: async () => {
    throw new Error('PR 评审态不支持启动安装包')
  }
}

const REVIEW_SCOPE: CycleScope = {
  projectId: 'pr-review',
  repoId: 'pr-review',
  hostId: 'local',
  workflow: 'acceptance'
}

/**
 * Renders an acceptance PR directly through the real AcceptanceBoard layout and
 * components (`AcceptanceJourneyNav`, `AcceptancePrepareSection`,
 * `AcceptanceGoalRows`, `AcceptanceMinutesSection`), with diff badges and
 * previous-value markers supplied via `CycleReviewDiffProvider`.
 */
export function AcceptancePrReviewBoard({
  diff,
  companionPlan,
  changedOnly
}: {
  diff: AcceptanceMaterialDiff
  companionPlan: PlanningMaterial | null
  changedOnly: boolean
}) {
  const spy = useAcceptanceJourneySpy()
  const contentRef = useRef<HTMLDivElement>(null)
  const taskPort = useMemo(() => nativeTaskPort(), [])
  const document = diff.head
  const effectivePlan: PlanningMaterial = useMemo(
    () =>
      companionPlan ?? {
        schema_version: 3,
        version: document.version,
        cycleId: document.cycleId,
        summary: { progress: '', risks: '' },
        goals: document.results.map((item) => ({
          goalId: item.goalId,
          title: item.goalId,
          metricTargets: []
        })),
        tasks: []
      },
    [companionPlan, document]
  )

  const openMaterial = (location: string) => {
    if (/^https?:\/\//i.test(location)) {
      openAppHttpLink(location)
    }
  }

  return (
    <CycleReviewDiffProvider value={{ diff, changedOnly }}>
      <main className="acc-board" lang="zh">
        <div className="acc-body">
          <AcceptanceJourneyNav
            active={spy.activeSection}
            readyToReview={true}
            onNavigate={spy.navigate}
          />
          <div
            className="acc-content"
            ref={contentRef}
            onScroll={() => spy.onPaneScroll(contentRef.current)}
            onFocusCapture={spy.clearNavigation}
            onWheel={spy.clearNavigation}
            onPointerDown={spy.clearNavigation}
            onTouchStart={spy.clearNavigation}
            onKeyDown={spy.onKeyDown}
          >
            <AcceptancePrepareSection
              document={document}
              packages={NOOP_PACKAGES}
              scope={{ repoId: 'pr-review', worktreeId: 'pr-review', hostId: 'local' }}
              disabled={true}
              onSendAction={noopSend}
              prepareReportPrompt={noopPrompt}
              onOpenMaterial={openMaterial}
              sectionRef={spy.sectionRefs.prepare}
              reviewMode={true}
            />

            <AcceptanceGoalRows
              plan={effectivePlan}
              document={document}
              disabled={true}
              scope={REVIEW_SCOPE}
              taskPort={taskPort}
              onGoalChange={noopGoalChange}
              onTask={noopAsync}
              onSnapshot={noop}
              membership={EMPTY_MEMBERSHIP}
              numbersFor={emptyNumbers}
              onOpenAnnotationPanel={noop}
              sectionRef={spy.sectionRefs.showcase}
            />

            <AcceptanceMinutesSection
              document={document}
              goals={effectivePlan.goals}
              disabled={true}
              edit={noopEdit}
              onSendAction={noopSend}
              sectionRef={spy.sectionRefs.minutes}
            />
          </div>
        </div>
      </main>
    </CycleReviewDiffProvider>
  )
}
