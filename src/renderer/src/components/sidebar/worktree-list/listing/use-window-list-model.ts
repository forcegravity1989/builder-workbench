import { useVersionSidebarProjection } from '@/workbench/version-sidebar-state'
import { showsWorkbenchVersionDirectory } from '@/workbench/sidebar-preferences'
import { isWorkbenchShell } from '@/workbench/is-workbench-shell'
import type { SidebarListModel, SidebarListModelArgs } from './sidebar-list-model'
import { useSidebarExternalWorktreeCards } from './use-external-worktree-cards'
import { useSidebarHostVisibleScope } from './use-host-visible-scope'
import { useSidebarSectionRows } from './use-section-rows'
import { useSidebarWorktreeSortOrder } from './use-sort-order'
import { useOrderHeldWhileEngaged } from './use-order-hold'
import { useVisibleSidebarWorktrees } from './use-visible-worktrees'
import {
  collectVersionDirectoryHiddenScope,
  scopeDetectedWorktreesForVersionSidebar,
  useVersionScopedWorktrees
} from './use-version-scoped-worktrees'
import {
  useWorkspaceTeamSources,
  worktreeMatchesWorkspaceTeam
} from '@/workbench/workspace-team-filter'
import { repoTeamSourceKey } from '@/workbench/team-project-sources'
import { useMemo } from 'react'

export function useWindowSidebarListModel(args: SidebarListModelArgs): SidebarListModel {
  const { filterState, sortBy, repoMap, repos, defaultHostId } = args
  const sortedIds = useOrderHeldWhileEngaged(
    useSidebarWorktreeSortOrder({ repoMap, sortBy }),
    sortBy
  )
  const {
    visibleWorktrees: hostFilteredWorktrees,
    pairedDeviceIdsByEnvironment,
    botListedWorktreeIdentities
  } = useVisibleSidebarWorktrees({
    filterState,
    sortBy,
    sortedIds,
    repoMap,
    worktreeLineageById: args.worktreeLineageById,
    defaultHostId,
    agentSendTargetWorktreeId: args.agentSendTargetWorktreeId
  })
  const { sources: teamSources } = useWorkspaceTeamSources(repos)
  const filteredWorktrees = useMemo(
    () =>
      teamSources
        ? hostFilteredWorktrees.filter((worktree) =>
            worktreeMatchesWorkspaceTeam(
              worktree,
              repoMap.get(worktree.repoId),
              defaultHostId,
              teamSources
            )
          )
        : hostFilteredWorktrees,
    [defaultHostId, hostFilteredWorktrees, repoMap, teamSources]
  )
  const teamRepos = useMemo(
    () => (teamSources ? repos.filter((repo) => teamSources.has(repoTeamSourceKey(repo))) : repos),
    [repos, teamSources]
  )
  const teamGroups = useMemo(() => {
    if (!teamSources) {
      return args.projectGroups
    }
    const groupIds = new Set(teamRepos.map((repo) => repo.projectGroupId))
    for (const group of args.projectGroups) {
      if (groupIds.has(group.id)) {
        let parentId = group.parentGroupId
        while (parentId && !groupIds.has(parentId)) {
          groupIds.add(parentId)
          parentId =
            args.projectGroups.find((candidate) => candidate.id === parentId)?.parentGroupId ?? null
        }
      }
    }
    return args.projectGroups.filter((group) => groupIds.has(group.id))
  }, [args.projectGroups, teamRepos, teamSources])
  const projection = useVersionSidebarProjection()
  const showVersions = showsWorkbenchVersionDirectory(args.settings)
  const detectedWorktreesInput = args.detectedWorktreesByRepo
  // #1134: hiding the directory hides its bound trees too; the projection unmounts with the
  // directory, so the hidden scope comes from the bindings on the tree records instead.
  // Non-Workbench shells have no directory or switch to recover it: keep native listing.
  const versions = useMemo(
    () =>
      showVersions
        ? projection
        : isWorkbenchShell()
          ? collectVersionDirectoryHiddenScope(filteredWorktrees, detectedWorktreesInput)
          : undefined,
    [showVersions, projection, filteredWorktrees, detectedWorktreesInput]
  )
  const { visibleWorktrees, pinnedOnlyIdentities } = useVersionScopedWorktrees({
    versions,
    filteredWorktrees,
    worktreeLineageById: args.worktreeLineageById,
    worktreeMap: args.worktreeMap
  })
  const visibleScope = useSidebarHostVisibleScope({
    filterState,
    defaultHostId,
    repos: teamRepos,
    projectGroups: teamGroups,
    folderWorkspaces: teamSources ? [] : args.folderWorkspaces,
    pairedDeviceIdsByEnvironment,
    botListedWorktreeIdentities
  })
  const detectedWorktreesByRepo = useMemo(
    () => scopeDetectedWorktreesForVersionSidebar(detectedWorktreesInput, versions),
    [detectedWorktreesInput, versions]
  )
  const externalWorktreeCards = useSidebarExternalWorktreeCards({
    repos,
    visibleReposForRows: visibleScope.visibleReposForRows,
    detectedWorktreesByRepo,
    filterRepoIds: filterState.filterRepoIds
  })
  const rowModel = useSidebarSectionRows({
    pinnedOnlyIdentities,
    groupBy: args.groupBy,
    sortBy: args.sortBy,
    projectOrderBy: args.projectOrderBy,
    pinnedDisplayPolicy: args.pinnedDisplayPolicy,
    defaultHostId,
    worktrees: visibleWorktrees,
    repos,
    repoMap,
    worktreeMap: args.worktreeMap,
    worktreeLineageById: args.worktreeLineageById,
    prCache: args.prCache,
    settings: args.settings,
    workspaceStatuses: args.workspaceStatuses,
    effectiveCollapsedGroups: args.collapsedGroups,
    agentSendTargetWorktreeId: args.agentSendTargetWorktreeId,
    projectGrouping: args.projectGrouping,
    visibleReposForRows: visibleScope.visibleReposForRows,
    visibleProjectGroupsForRows: visibleScope.visibleProjectGroupsForRows,
    visibleFolderWorkspacesForRows: visibleScope.visibleFolderWorkspacesForRows,
    importedWorktreesByRepo: externalWorktreeCards.importedWorktreesByRepo,
    newExternalWorktreesInboxByRepo: externalWorktreeCards.newExternalWorktreesInboxByRepo,
    filterRepoIds: filterState.filterRepoIds,
    visibleWorkspaceHostIds: filterState.visibleWorkspaceHostIds,
    workspaceHostScope: filterState.workspaceHostScope
  })
  return {
    visibleWorktrees,
    versionWorktrees: showVersions ? filteredWorktrees : undefined,
    visibleScope,
    externalWorktreeCards,
    rowModel
  }
}
