import { taskSourceRepos } from '../project-task-sources'
import { useAppStore } from '@/store'
import { useManagedProject } from '../ManagedProjectContext'
import { nativeTaskPort } from '../native-task-port'
import { projectExecutionRepos } from '../shared-project-versions'
import { useState, type RefObject } from 'react'
import type { VersionCycleContext } from '../version-cycle/cycle-context'
import { openAcceptanceSource } from '../version-cycle/open-acceptance-source'
import type { usePlanningMaterial } from './use-planning-material'
import { usePriorCarryovers } from './use-prior-carryovers'
import { usePriorLiveOpen } from './use-prior-live-open'

/** Read one prior source and open its fixed snapshot without changing editable material. */
export function usePlanningPriorReview({
  context,
  material,
  selectionKey,
  currentSelection,
  onAct
}: {
  context: VersionCycleContext
  material: ReturnType<typeof usePlanningMaterial>
  selectionKey: string
  currentSelection: RefObject<string>
  onAct: (operation: () => Promise<unknown>) => Promise<void>
}) {
  const { scope, worktreeId } = context
  const plan = material.draft?.document
  const prior = usePriorCarryovers(
    scope,
    worktreeId,
    plan?.summary.progressSource,
    context.materialRefresh,
    plan?.version,
    plan?.cycleId
  )
  const progressSource = prior.state.kind === 'ready' ? prior.state.source : undefined
  // Live state supplements an unmarked frozen record; it never asserts carryover.
  const liveRefs =
    prior.state.kind === 'ready' ? prior.state.carryovers.openReadbackReferences : null
  const liveEnabled =
    prior.state.kind === 'ready' &&
    !prior.state.carryovers.issueMarksRecorded &&
    Boolean(progressSource)
  // Frozen references may no longer carry a version label. Read them by identity.
  const project = useManagedProject()
  const repos = useAppStore((state) => (project ? taskSourceRepos(state) : null))
  const priorScope =
    project && scope && repos
      ? {
          ...scope,
          projectRepoIds: projectExecutionRepos(project.data.manifest, repos).map((repo) => repo.id)
        }
      : scope
  const priorLive = usePriorLiveOpen(
    priorScope,
    worktreeId,
    project ? nativeTaskPort() : context.taskPort,
    liveRefs,
    liveEnabled,
    context.materialRefresh
  )
  const [openingSource, setOpeningSource] = useState(false)
  const openAcceptance = () =>
    void onAct(async () => {
      if (openingSource) {
        return
      }
      setOpeningSource(true)
      try {
        if (material.draft?.dirty && !(await material.flush())) {
          throw new Error('当前计划修改尚未保存，请处理保存提示后再查看验收依据。')
        }
        if (currentSelection.current !== selectionKey) {
          return
        }
        if (progressSource) {
          if (!scope || !worktreeId || !plan) {
            throw new Error('计划工作区尚未就绪。')
          }
          await openAcceptanceSource(
            scope,
            worktreeId,
            progressSource,
            { version: plan.version, cycleId: plan.cycleId },
            () => currentSelection.current === selectionKey
          )
        } else {
          throw new Error('当前计划还没有可读取的验收依据。')
        }
      } finally {
        setOpeningSource(false)
      }
    })
  return { prior, progressSource, priorLive, openingSource, openAcceptance }
}
