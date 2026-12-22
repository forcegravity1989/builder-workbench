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
  const history = useMemo(() => nativeVersionHistoryPort(owner), [owner])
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
