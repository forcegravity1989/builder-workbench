import { useManagedProject } from '../ManagedProjectContext'
import { projectFileRevision } from '../shared-project-data'
import type { VersionHistoryPort } from '../../../../shared/workbench/version-history'
import { useMemo } from 'react'
import type { AcceptanceMaterialDiff } from '../../../../shared/workbench/cycle-material-diff'
import type { PlanningMaterial } from '../../../../shared/workbench/version-material'
import type { VersionCycleContext } from '../version-cycle/cycle-context'
import type { CycleEntry } from '../version-cycle/cycle-workspace-context'
import { nativePackagePipelinePort } from '../package-pipeline-port'
import { nativeVersionHistoryPort } from '../version-history-port'
import { AcceptanceBoard } from './AcceptanceBoard'
import { AcceptancePrReviewBoard } from './AcceptancePrReviewBoard'
import { useWorkbenchScreenUsage } from '../workbench-screen-usage'

/**
 * The native cycle shell supplies its real session and adapters at the navigation
 * boundary. No metrics port: v10 keeps metric evidence in the report only, so the
 * board has no metrics surface to feed.
 */
export function AcceptancePage({
  context,
  entry,
  reviewData
}: {
  context: VersionCycleContext
  entry: CycleEntry
  reviewData?: {
    diff: AcceptanceMaterialDiff
    companionPlan: PlanningMaterial | null
    changedOnly: boolean
  }
}) {
  const owner = context.scope?.runtimeOwnerEnvironmentId
  const project = useManagedProject()?.data
  const history = useMemo<VersionHistoryPort>(() => {
    const port = nativeVersionHistoryPort(owner)
    if (!project) {
      return port
    }
    return {
      ...port,
      async readPlan({ planRef }) {
        const raw = project.files[`.bw/planning/${planRef.version}/data.json`]
        const document = project.plans.find((row) => row.version === planRef.version)
        if (
          !raw ||
          !document ||
          planRef.kind !== 'committed' ||
          planRef.cycleId !== document.cycleId ||
          planRef.revision !== (await projectFileRevision(raw))
        ) {
          throw new Error('工作稿引用的计划与当前归档不同，请返回版本总览核对后继续验收。')
        }
        return {
          document,
          planRef,
          revision: planRef.revision,
          source: {
            kind: 'committed',
            sourceCommit: planRef.sourceCommit,
            baselineCommit: project.revision,
            baselineRef: 'main'
          }
        }
      }
    }
  }, [owner, project])
  const packages = useMemo(() => nativePackagePipelinePort(owner), [owner])
  useWorkbenchScreenUsage('workbench-acceptance', true)
  if (reviewData) {
    return (
      <AcceptancePrReviewBoard
        diff={reviewData.diff}
        companionPlan={reviewData.companionPlan}
        changedOnly={reviewData.changedOnly}
      />
    )
  }
  return <AcceptanceBoard context={context} history={history} packages={packages} entry={entry} />
}
