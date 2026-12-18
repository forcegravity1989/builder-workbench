import { useMemo } from 'react'
import type { VersionSidebarProjection } from '@/workbench/version-sidebar-state'
import type { WorktreeLineage } from '../../../../../../shared/worktree/lineage-types'
import type { Worktree } from '../../../../../../shared/worktree/types'
import { getWorktreeHostIdentity } from '../../../../../../shared/worktree/host-qualified-identity'
import { getPinnedSectionWorktrees } from '../../../../../../shared/sidebar-list/lineage/pinned-section-worktrees'
import { normalizeStoredWorkbenchVersionBinding } from '../../../../../../shared/workbench/version-binding'
type VersionSidebarScope = Pick<VersionSidebarProjection, 'worktreeIdentities'>

/**
 * With the directory hidden the version nav unmounts and unpublishes its projection (#1134),
 * so the hidden scope derives from the bindings on the tree records — the sole source of
 * version ownership — mirroring what the mounted catalog would publish for live bindings.
 */
export function collectVersionBoundIdentities(trees: Iterable<Worktree>): Set<string> {
  const identities = new Set<string>()
  for (const tree of trees) {
    if (tree.isArchived || !normalizeStoredWorkbenchVersionBinding(tree.workbenchVersionBinding)) {
      continue
    }
    identities.add(getWorktreeHostIdentity(tree))
  }
  return identities
}

export function collectVersionDirectoryHiddenScope(
  trees: Iterable<Worktree>,
  detectedByRepo: Record<string, { worktrees: readonly Worktree[] }>
): VersionSidebarScope {
  const identities = collectVersionBoundIdentities(trees)
  for (const detected of Object.values(detectedByRepo)) {
    for (const identity of collectVersionBoundIdentities(detected.worktrees)) {
      identities.add(identity)
    }
  }
  return { worktreeIdentities: identities }
}
type VersionScopedWorktreesArgs = {
  versions?: VersionSidebarScope
  filteredWorktrees: readonly Worktree[]
  worktreeLineageById: Readonly<Record<string, WorktreeLineage>>
  worktreeMap: ReadonlyMap<string, Worktree>
}

/**
 * Version-bound trees can still reach Pinned, but cannot also render in the native project groups.
 */
export function scopeWorktreesForVersionSidebar(args: VersionScopedWorktreesArgs): {
  visibleWorktrees: Worktree[]
  pinnedOnlyIdentities?: ReadonlySet<string>
} {
  const { versions, filteredWorktrees, worktreeLineageById, worktreeMap } = args
  if (!versions?.worktreeIdentities.size) {
    return { visibleWorktrees: [...filteredWorktrees] }
  }
  const pinnedIdentities = new Set(
    getPinnedSectionWorktrees(filteredWorktrees, worktreeLineageById, worktreeMap).map(
      getWorktreeHostIdentity
    )
  )
  return {
    visibleWorktrees: filteredWorktrees.filter((tree) => {
      const identity = getWorktreeHostIdentity(tree)
      return pinnedIdentities.has(identity) || !versions.worktreeIdentities.has(identity)
    }),
    pinnedOnlyIdentities: new Set(
      [...pinnedIdentities].filter((identity) => versions.worktreeIdentities.has(identity))
    )
  }
}

export function scopeDetectedWorktreesForVersionSidebar<
  T extends { worktrees: readonly Worktree[] }
>(byRepo: Record<string, T>, versions?: VersionSidebarScope): Record<string, T> {
  if (!versions?.worktreeIdentities.size) {
    return byRepo
  }
  return Object.fromEntries(
    Object.entries(byRepo).map(([id, detected]) => [
      id,
      {
        ...detected,
        worktrees: detected.worktrees.filter(
          (tree) => !versions.worktreeIdentities.has(getWorktreeHostIdentity(tree))
        )
      }
    ])
  )
}

export function useVersionScopedWorktrees(args: VersionScopedWorktreesArgs): {
  visibleWorktrees: Worktree[]
  pinnedOnlyIdentities?: ReadonlySet<string>
} {
  const { versions, filteredWorktrees, worktreeLineageById, worktreeMap } = args
  return useMemo(
    () =>
      scopeWorktreesForVersionSidebar({
        versions,
        filteredWorktrees,
        worktreeLineageById,
        worktreeMap
      }),
    [filteredWorktrees, versions, worktreeLineageById, worktreeMap]
  )
}
