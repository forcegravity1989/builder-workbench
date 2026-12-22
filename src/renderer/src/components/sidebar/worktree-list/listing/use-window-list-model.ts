import { selectDetectedWorktreesByRepo } from '@/store/workspaces/catalog/workspace-record-fields'
import { useVersionSidebarProjection } from '@/workbench/version-sidebar-state'
import {
  canHideWorkbenchVersionBoundTrees,
  showsWorkbenchVersionDirectory
} from '@/workbench/sidebar-preferences'
import { useAppStoreWithHostStatuses } from '@/store/slices/runtime-status/views/use-runtime-status-view'
import { selectSidebarLineageParentIdentities } from '@/store/slices/worktrees/metadata/cross-store-lineage-parents'
import { createHostScopedRepoOf } from '../../../../../../shared/sidebar-list/feed/sidebar-feed-index'
import {
  filterCollapsedGroupsForProjectWindow,
  filterReposForProjectWindow,
  filterRowsForProjectWindow,
  scopeFolderWorkspacesForProjectWindow,
  scopeWorktreesForProjectWindow
} from '../../../../../../shared/sidebar-list/project-window-scope'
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
  projectGroupsForWorkspaceTeam,
  useWorkspaceTeamSources,
  worktreeMatchesWorkspaceTeam
} from '@/workbench/workspace-team-filter'
import { repoTeamSourceKey } from '@/workbench/team-project-sources'
import { useMemo } from 'react'

export function useWindowSidebarListModel(args: SidebarListModelArgs): SidebarListModel {
  const {
    filterState,
    sortBy,
    repoMap,
    repos,
    defaultHostId,
    folderWorkspaces,
    projectWindowScope
  } = args
  const isTabScope = projectWindowScope?.kind === 'tab'
  const effectiveFilterState = useMemo<SidebarListModelArgs['filterState']>(
    () =>
      projectWindowScope
        ? {
            ...filterState,
            filterRepoIds: [],
            visibleWorkspaceHostIds: null,
            workspaceHostScope: 'all',
            hidePoppedOutWorkspaces: false,
            // Tab windows have no filter bar; inherited row filters must never hide the source workspace.
            ...(isTabScope
              ? {
                  showSleepingWorkspaces: true,
                  hideDefaultBranchWorkspace: false,
                  hideAutomationGeneratedWorkspaces: false,
                  hideCliCreatedWorkspaces: false,
                  hideDetachedHeadWorkspaces: false,
                  hideWorkspacesFromOtherDevices: false
                }
              : {})
          }
        : filterState,
    [filterState, projectWindowScope, isTabScope]
  )
  const sortedIds = useOrderHeldWhileEngaged(
    useSidebarWorktreeSortOrder({ repoMap, sortBy }),
    sortBy
  )
  const {
    visibleWorktrees: rawVisibleWorktrees,
    pairedDeviceIdsByEnvironment,
    botListedWorktreeIdentities
  } = useVisibleSidebarWorktrees({
    filterState: effectiveFilterState,
    sortBy,
    sortedIds,
    repoMap,
    worktreeLineageById: args.worktreeLineageById,
    defaultHostId,
    agentSendTargetWorktreeId: args.agentSendTargetWorktreeId,
    ignoreBotListed: isTabScope,
    ignoreHiddenProjects: isTabScope
  })
  const repoOf = useMemo(() => createHostScopedRepoOf(repos, repoMap), [repos, repoMap])
  const lineageParentIdentities = useAppStoreWithHostStatuses(selectSidebarLineageParentIdentities)
  const scopedWorktrees = useMemo(
    () =>
      scopeWorktreesForProjectWindow({
        scope: projectWindowScope,
        allWorktrees: rawVisibleWorktrees,
        repoOf,
        defaultHostId,
        worktreeLineageById: args.worktreeLineageById,
        lineageParentIdentities
      }).scopedWorktrees,
    [
      projectWindowScope,
      rawVisibleWorktrees,
      repoOf,
      defaultHostId,
      args.worktreeLineageById,
      lineageParentIdentities
    ]
  )
  const scopedRepos = useMemo(
    () => (projectWindowScope ? filterReposForProjectWindow(repos, projectWindowScope) : repos),
    [projectWindowScope, repos]
  )
  const { scopedFolderWorkspaces, scopedProjectGroups } = useMemo(
    () =>
      scopeFolderWorkspacesForProjectWindow({
        scope: projectWindowScope,
        folderWorkspaces,
        projectGroups: args.projectGroups
      }),
    [folderWorkspaces, args.projectGroups, projectWindowScope]
  )
  const { sources: selectedTeamSources } = useWorkspaceTeamSources(repos)
  const teamSources = projectWindowScope ? null : selectedTeamSources
  const filteredWorktrees = useMemo(
    () =>
      teamSources
        ? scopedWorktrees.filter((worktree) =>
            worktreeMatchesWorkspaceTeam(worktree, repoOf(worktree), defaultHostId, teamSources)
          )
        : scopedWorktrees,
    [defaultHostId, repoOf, scopedWorktrees, teamSources]
  )
  const teamRepos = useMemo(
    () =>
      teamSources
        ? scopedRepos.filter((repo) => teamSources.has(repoTeamSourceKey(repo)))
        : scopedRepos,
    [scopedRepos, teamSources]
  )
  const teamGroups = useMemo(
    () =>
      teamSources
        ? projectGroupsForWorkspaceTeam(scopedProjectGroups, teamRepos, defaultHostId)
        : scopedProjectGroups,
    [defaultHostId, scopedProjectGroups, teamRepos, teamSources]
  )
  const visibleScope = useSidebarHostVisibleScope({
    filterState: effectiveFilterState,
    defaultHostId,
    repos: teamRepos,
    projectGroups: teamGroups,
    folderWorkspaces: teamSources ? [] : scopedFolderWorkspaces,
    pairedDeviceIdsByEnvironment,
    botListedWorktreeIdentities: isTabScope ? undefined : botListedWorktreeIdentities
  })
  const isSingleWorkspaceScope =
    projectWindowScope?.kind === 'workspace' || projectWindowScope?.kind === 'tab'
  const projection = useVersionSidebarProjection()
  const projectScopedWindow = Boolean(projectWindowScope)
  const directoryVisible = !projectScopedWindow && showsWorkbenchVersionDirectory(args.settings)
  const availableDetectedWorktrees = selectDetectedWorktreesByRepo(args)
  // #1134: hiding the directory hides its bound trees too; the projection unmounts with the
  // directory, so the hidden scope comes from the bindings on the tree records instead.
  const versions = useMemo(
    () =>
      directoryVisible
        ? projection
        : canHideWorkbenchVersionBoundTrees(projectScopedWindow)
          ? collectVersionDirectoryHiddenScope(filteredWorktrees, availableDetectedWorktrees)
          : undefined,
    [
      directoryVisible,
      projectScopedWindow,
      projection,
      filteredWorktrees,
      availableDetectedWorktrees
    ]
  )
  const { visibleWorktrees, pinnedOnlyIdentities } = useVersionScopedWorktrees({
    versions,
    filteredWorktrees,
    worktreeLineageById: args.worktreeLineageById,
    worktreeMap: args.worktreeMap
  })
  const detectedWorktreesByRepo = useMemo(
    () => scopeDetectedWorktreesForVersionSidebar(availableDetectedWorktrees, versions),
    [availableDetectedWorktrees, versions]
  )
  const externalWorktreeCards = useSidebarExternalWorktreeCards({
    repos,
    visibleReposForRows: isSingleWorkspaceScope ? [] : visibleScope.visibleReposForRows,
    detectedWorktreesByRepo,
    filterRepoIds: effectiveFilterState.filterRepoIds
  })
  const effectiveCollapsedGroups = useMemo(
    () =>
      projectWindowScope
        ? filterCollapsedGroupsForProjectWindow(args.collapsedGroups)
        : args.collapsedGroups,
    [args.collapsedGroups, projectWindowScope]
  )
  const rawRowModel = useSidebarSectionRows({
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
    effectiveCollapsedGroups,
    agentSendTargetWorktreeId: args.agentSendTargetWorktreeId,
    projectGrouping: args.projectGrouping,
    visibleReposForRows: visibleScope.visibleReposForRows,
    visibleProjectGroupsForRows: visibleScope.visibleProjectGroupsForRows,
    visibleFolderWorkspacesForRows: visibleScope.visibleFolderWorkspacesForRows,
    importedWorktreesByRepo: externalWorktreeCards.importedWorktreesByRepo,
    newExternalWorktreesInboxByRepo: externalWorktreeCards.newExternalWorktreesInboxByRepo,
    filterRepoIds: effectiveFilterState.filterRepoIds,
    visibleWorkspaceHostIds: effectiveFilterState.visibleWorkspaceHostIds,
    workspaceHostScope: effectiveFilterState.workspaceHostScope,
    ignoreHiddenProjects: isTabScope
  })
  const rowModel = useMemo(
    () =>
      projectWindowScope
        ? {
            ...rawRowModel,
            rows: filterRowsForProjectWindow(rawRowModel.rows, projectWindowScope),
            sectionRows: filterRowsForProjectWindow(rawRowModel.sectionRows, projectWindowScope)
          }
        : rawRowModel,
    [projectWindowScope, rawRowModel]
  )
  return {
    visibleWorktrees,
    versionWorktrees: directoryVisible ? filteredWorktrees : undefined,
    visibleScope,
    externalWorktreeCards,
    rowModel
  }
}
