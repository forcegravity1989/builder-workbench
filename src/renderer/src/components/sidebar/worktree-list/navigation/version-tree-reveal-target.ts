import type { Worktree } from '../../../../../../shared/worktree/types'
import type { WorktreeLineage } from '../../../../../../shared/worktree/lineage-types'
import { getWorktreeHostIdentity } from '../../../../../../shared/worktree/host-qualified-identity'
import { isPinnedSectionWorktree } from '../../../../../../shared/sidebar-list/lineage/pinned-section-worktrees'
import { normalizeStoredWorkbenchVersionBinding } from '../../../../../../shared/workbench/version-binding'
import { useAppStore } from '@/store'
import {
  canHideWorkbenchVersionBoundTrees,
  showsWorkbenchVersionDirectory
} from '@/workbench/sidebar-preferences'
import { currentWindowProjectScope } from '@/lib/workspace/ownership/window-ownership-client'
import {
  getVersionSidebarProjection,
  getVersionTreeOwner,
  subscribeVersionSidebar,
  requestVersionTreeWorktreeReveal
} from '@/workbench/version-sidebar-state'
import { resolveSidebarRevealRoute } from './version-tree-reveal-route'

export function getVersionTreeRevealTarget(
  worktree: Worktree,
  worktrees: readonly Worktree[],
  lineage: Readonly<Record<string, WorktreeLineage>>,
  worktreeMap: ReadonlyMap<string, Worktree>
) {
  if (!showsWorkbenchVersionDirectory(useAppStore.getState().settings)) {
    return null
  }
  const { worktreeIdentities } = getVersionSidebarProjection()
  const worktreeIdentity = getWorktreeHostIdentity(worktree)
  const rowKey = getVersionTreeOwner(worktreeIdentity)
  if (!rowKey) {
    return null
  }
  const binding = normalizeStoredWorkbenchVersionBinding(worktree.workbenchVersionBinding)
  if (
    !binding ||
    resolveSidebarRevealRoute({
      worktreeIdentity,
      versionTreeIdentities: worktreeIdentities,
      isPinnedVersionBound: isPinnedSectionWorktree(worktree, worktrees, lineage, worktreeMap)
    }) !== 'version-tree'
  ) {
    return null
  }
  return { rowKey, version: binding.version, worktreeIdentity }
}

/**
 * A bound, unpinned tree has no row anywhere while the directory is hidden (#1134). The reveal
 * confirmation counts the switch as one of the filters hiding it and re-enables it on confirm.
 */
export function isHiddenByVersionDirectory(
  worktree: Worktree,
  worktrees: readonly Worktree[],
  lineage: Readonly<Record<string, WorktreeLineage>>,
  worktreeMap: ReadonlyMap<string, Worktree>
): boolean {
  // Only a window that renders the switch can hide by it, so only there may the confirmation
  // promise to re-enable it (#1134).
  if (!canHideWorkbenchVersionBoundTrees(Boolean(currentWindowProjectScope()))) {
    return false
  }
  if (showsWorkbenchVersionDirectory(useAppStore.getState().settings)) {
    return false
  }
  if (
    worktree.isArchived ||
    !normalizeStoredWorkbenchVersionBinding(worktree.workbenchVersionBinding)
  ) {
    return false
  }
  return !isPinnedSectionWorktree(worktree, worktrees, lineage, worktreeMap)
}

// Adjusting Orca's filters can mount a project before its catalog assigns a version row.
// Preserve native fallback while waiting, and give subsequent input priority over scrolling.
export function watchAdjustedVersionReveal(
  worktree: Worktree,
  highlight: boolean,
  latest: {
    readonly current: {
      worktrees: readonly Worktree[]
      worktreeLineageById: Readonly<Record<string, WorktreeLineage>>
      worktreeMap: ReadonlyMap<string, Worktree>
    }
  }
): (() => void) | undefined {
  if (
    !showsWorkbenchVersionDirectory(useAppStore.getState().settings) ||
    !normalizeStoredWorkbenchVersionBinding(worktree.workbenchVersionBinding)
  ) {
    return
  }
  const identity = getWorktreeHostIdentity(worktree)
  const events = new AbortController()
  const stop = () => {
    unsubscribe()
    events.abort()
  }
  const unsubscribe = subscribeVersionSidebar(() => {
    if (!getVersionTreeOwner(identity)) {
      return
    }
    const { worktrees, worktreeLineageById, worktreeMap } = latest.current
    const tree = worktrees.find((item) => getWorktreeHostIdentity(item) === identity)
    const target =
      tree && getVersionTreeRevealTarget(tree, worktrees, worktreeLineageById, worktreeMap)
    stop()
    if (target) {
      requestVersionTreeWorktreeReveal({ ...target, highlight })
    }
  })
  for (const event of ['pointerdown', 'keydown', 'wheel']) {
    window.addEventListener(event, stop, { capture: true, signal: events.signal })
  }
  return stop
}
