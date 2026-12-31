import { useSyncExternalStore } from 'react'
import type { VersionCycleContext } from './version-cycle/cycle-context'
import type { CycleScope } from './version-cycle/ports'
import type {
  AcceptanceMaterial,
  PlanningMaterial,
  PlanningProgressSource
} from '../../../shared/workbench/version-material'
import type { CyclePrTarget } from '../../../shared/workbench/cycle-pr-review'
import type { ReviewRepoIdentity } from '../../../shared/workbench/pr-review-request'
import type { Repo } from '../../../shared/repository/repo-types'
import type { TaskSourceContext } from '../../../shared/work-items/task-source-context'
import type {
  GitHubWorkItem,
  GitHubWorkItemDetails
} from '../../../shared/github/work-items/work-item-types'
import type { GitHubRepositoryIdentity as GitHubOwnerRepo } from '../../../shared/github/repositories/repository-identity'
import type { CodeHubTaskDetail, CodeHubTaskItem } from '../../../shared/codehub-tasks'

// View memory only: successful native launches survive screen switches, never a
// renderer restart. No material or session state is inferred from this record.
const startedCycles = new Set<string>()

export function cycleStartedViewKey({
  scope,
  worktreeId,
  worktreeInstanceId,
  version
}: Pick<VersionCycleContext, 'scope' | 'worktreeId' | 'worktreeInstanceId' | 'version'>):
  | string
  | undefined {
  return scope && worktreeId
    ? JSON.stringify([
        scope.projectId,
        scope.repoId,
        scope.hostId,
        scope.runtimeOwnerEnvironmentId ?? '',
        scope.workflow,
        worktreeId,
        worktreeInstanceId ?? '',
        version
      ])
    : undefined
}

export function hasCycleStarted(key: string | undefined): boolean {
  return key !== undefined && startedCycles.has(key)
}

/** Call only after start() confirms that the native run's session opened. */
export function markCycleStarted(key: string | undefined): void {
  if (key !== undefined) {
    startedCycles.add(key)
  }
}

export function goalCardViewKey(scope: CycleScope | null, version: string, goalId: string) {
  return scope
    ? `workbench.goal-card:${JSON.stringify([
        scope.projectId,
        scope.repoId,
        scope.hostId,
        scope.runtimeOwnerEnvironmentId ?? '',
        scope.workflow,
        version,
        goalId
      ])}`
    : undefined
}

export function readGoalCardExpanded(key: string | undefined, fallback: boolean): boolean {
  if (!key) {
    return fallback
  }
  try {
    const value = window.localStorage.getItem(key)
    return value === 'true' ? true : value === 'false' ? false : fallback
  } catch {
    return fallback
  }
}

export function writeGoalCardExpanded(key: string | undefined, expanded: boolean): void {
  if (!key) {
    return
  }
  try {
    window.localStorage.setItem(key, String(expanded))
  } catch {
    // A denied browser storage keeps this view's in-memory state usable.
  }
}

/**
 * BW sub-view inside the shared Orca `artifacts` slot (see workbench-nav.ts):
 * plan and acceptance are two sidebar entries over one TopLevelView value,
 * so the upstream union stays untouched.
 */
export type CycleView = 'plan' | 'acceptance'

/** One navigation's verified bytes; never a material selection or a persistent cache. */
export type FixedAcceptanceBrowse = {
  scope: CycleScope
  originWorktreeId: string
  originWorktreeInstanceId: string | null
  originExecutionHostId: string | null
  originPlan: Pick<PlanningMaterial, 'version' | 'cycleId'>
  source: PlanningProgressSource
  acceptance: AcceptanceMaterial
  plan: PlanningMaterial | null
}

/** Active PR/MR visual review session mounted inside the plan or acceptance screen. */
export type CyclePrReviewSession =
  | {
      provider: 'github'
      target: CyclePrTarget
      repo: Repo
      identity: ReviewRepoIdentity
      prNumber: number
      workItem: GitHubWorkItem
      sourceContext: TaskSourceContext
      prRepo: GitHubOwnerRepo
      initialDetails?: GitHubWorkItemDetails | null
    }
  | {
      provider: 'codehub'
      target: CyclePrTarget
      repo: Repo
      identity: ReviewRepoIdentity
      prNumber: number
      taskItem: CodeHubTaskItem
      sourceContext: TaskSourceContext
      initialDetail?: CodeHubTaskDetail | null
    }

let current: CycleView = 'plan'
let fixedAcceptanceBrowse: FixedAcceptanceBrowse | null = null
let cyclePrReview: CyclePrReviewSession | null = null
const listeners = new Set<() => void>()

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function getCycleView(): CycleView {
  return current
}

export function setCycleView(view: CycleView): void {
  if (current === view && fixedAcceptanceBrowse === null && cyclePrReview === null) {
    return
  }
  current = view
  fixedAcceptanceBrowse = null
  cyclePrReview = null
  listeners.forEach((listener) => listener())
}

export function openFixedAcceptanceBrowse(view: FixedAcceptanceBrowse): void {
  current = 'acceptance'
  fixedAcceptanceBrowse = view
  cyclePrReview = null
  listeners.forEach((listener) => listener())
}

export function clearFixedAcceptanceBrowse(): void {
  if (fixedAcceptanceBrowse === null) {
    return
  }
  fixedAcceptanceBrowse = null
  listeners.forEach((listener) => listener())
}

export function useFixedAcceptanceBrowse(): FixedAcceptanceBrowse | null {
  return useSyncExternalStore(
    subscribe,
    () => fixedAcceptanceBrowse,
    () => null
  )
}

export function openCyclePrReview(session: CyclePrReviewSession): void {
  current = session.target.workflow
  fixedAcceptanceBrowse = null
  cyclePrReview = session
  listeners.forEach((listener) => listener())
}

export function clearCyclePrReview(): void {
  if (cyclePrReview === null) {
    return
  }
  cyclePrReview = null
  listeners.forEach((listener) => listener())
}

export function getCyclePrReview(): CyclePrReviewSession | null {
  return cyclePrReview
}

export function useCyclePrReview(): CyclePrReviewSession | null {
  return useSyncExternalStore(
    subscribe,
    () => cyclePrReview,
    () => null
  )
}

export function useCycleView(): CycleView {
  return useSyncExternalStore(subscribe, getCycleView, getCycleView)
}
