import {
  projectGroupsForWorkspaceTeam,
  readWorkspaceTeamSources,
  worktreeMatchesWorkspaceTeam
} from '@/workbench/workspace-team-filter'
import { createHostScopedRepoOf } from '../../../../../../shared/sidebar-list/feed/sidebar-feed-index'
import { repoTeamSourceKey } from '@/workbench/team-project-sources'
import {
  canHideWorkbenchVersionBoundTrees,
  getWorkbenchWorkspaceHostGrouping,
  showsWorkbenchVersionDirectory
} from '@/workbench/sidebar-preferences'
import { getVersionSidebarProjection } from '@/workbench/version-sidebar-state'
import {
  collectVersionDirectoryHiddenScope,
  scopeWorktreesForVersionSidebar,
  scopeDetectedWorktreesForVersionSidebar
} from './use-version-scoped-worktrees'
import {
  selectDetectedWorktreesByRepo,
  selectWorktreesByRepo,
  selectFolderWorkspaces
} from '@/store/workspaces/catalog/workspace-record-fields'
import {
  buildImportedWorktreesCardCandidates,
  getExternalWorktreeNoticeFilterRepoIds
} from './imported-worktrees-card-candidates'
import { buildNewExternalWorktreesInboxCandidates } from './new-external-worktrees-inbox-candidates'
import {
  selectPendingWorktreeCreationKeys,
  toPendingCreationRefs
} from './pending-worktree-creation-keys'
import { selectSidebarLineageParentIdentities } from '@/store/slices/worktrees/metadata/cross-store-lineage-parents'
import { getProjectGroupingSettings } from '../../../../../../shared/project/grouping/project-grouping-settings'
import type { Worktree } from '../../../../../../shared/worktree/types'
import type { AppState } from '@/store/types'
import type { RuntimeStatuses } from '@/store/slices/runtime-status/views/runtime-status-owner'
import { getHostDisplayLabelOverrides } from '../../../../../../shared/execution-host/host-setting-overrides'
import {
  getLocalExecutionHostLabel,
  getSettingsFocusedExecutionHostId
} from '../../../../../../shared/execution-host/execution-host'
import { getIndexedRepoMap } from '@/store/repos/repository-catalog-index'
import { getIndexedWorktreeMap } from '@/store/slices/worktrees/listing/worktree-catalog-index'
import { getProjectHostSetupProjectionFromState } from '@/store/projects/project-host-setup-selector'
import { planSidebarRows } from '../../../../../../shared/sidebar-list/sidebar-row-plan'
import { createSidebarPRGroupReader } from '../grouping/pr-group-key'
import { getPinnedWorktreeDisplayPolicy } from '../../../../../../shared/sidebar-list/row-types'
import type { HostSectionRow } from '../../../../../../shared/sidebar-list/hosts/host-section-rows'
import { renderSidebarFeedRows } from '../../../../../../shared/sidebar-list/feed/sidebar-feed-rows'
import { orderHostSectionOptions } from '../../../../../../shared/sidebar-list/hosts/host-section-order'
import { buildSidebarHostOptions } from '../controls/sidebar-host-options'
import { getLogicalRepoOrderRankById } from '../../../../../../shared/sidebar-list/sections/project-section-order'
import { selectWorktreeListReviewCacheInputs } from './review-cache-inputs'
import {
  filterProjectGroupsForVisibleHosts,
  filterReposForVisibleHosts,
  getVisibleSidebarHostIdSet,
  usesSidebarHostSectionCollapse
} from '../../../../../../shared/sidebar-list/hosts/host-filtering'
import { filterFolderWorkspacesForSidebar } from '../../../../../../shared/sidebar-list/folders/folder-workspace-project-visibility'
import {
  EMPTY_PAIRED_DEVICE_IDS_BY_ENVIRONMENT,
  getPairedDeviceIdsByEnvironment
} from '../../../../../../shared/workspace-view/workspace-creator-visibility'
import { getEmptyProjectPlaceholderRepoIds } from '../../../../../../shared/sidebar-list/catalog/empty-project-placeholder-repos'
import { readHiddenVmCheckouts } from '@/runtime/ephemeral-vm/vm-create-hidden-checkouts'
import { selectWorkspaceBoardStatuses } from '@/store/workspaces/status/host-workspace-status-columns'
import { indexHiddenProjects } from '../../../../../../shared/project/catalog/hidden-projects'
import { selectWslHostsServing } from '@/runtime/hosts/wsl/use-wsl-hosts-enabled'
import { selectEphemeralVmHostLifecycles } from '@/store/slices/ephemeral-vm/ephemeral-vm-lifecycle'
import {
  filterCollapsedGroupsForProjectWindow,
  filterReposForProjectWindow,
  scopeFolderWorkspacesForProjectWindow,
  type ProjectWindowScope
} from '../../../../../../shared/sidebar-list/project-window-scope'
import {
  withoutPoppedOutFolderWorkspaces,
  withoutPoppedOutRepos
} from '../../../../../../shared/sidebar-list/windows/popped-out-workspace-filter'
import type { WindowOwnershipLookup } from '../../../../../../shared/window-ownership/window-ownership-lookup'

export function computeRenderedSidebarRows(
  state: AppState,
  statuses: RuntimeStatuses,
  visibleWorktrees: readonly Worktree[],
  projectWindowScope?: ProjectWindowScope,
  poppedOutFilter?: {
    readonly hidePoppedOutWorkspaces: boolean
    readonly windowOwnership: WindowOwnershipLookup
    readonly thisWindowKey: string
  }
): HostSectionRow[] {
  if (projectWindowScope?.kind === 'pending') {
    return []
  }
  const defaultHostId = getSettingsFocusedExecutionHostId(state.settings)
  const pinnedDisplayPolicy = getPinnedWorktreeDisplayPolicy(state.settings)
  const projection = getProjectHostSetupProjectionFromState(state)
  const visibleHostIdSet = projectWindowScope
    ? null
    : getVisibleSidebarHostIdSet(state.visibleWorkspaceHostIds, state.workspaceHostScope)
  const allProjectGroups = state.projectGroups ?? []
  const { scopedFolderWorkspaces, scopedProjectGroups } = scopeFolderWorkspacesForProjectWindow({
    scope: projectWindowScope,
    folderWorkspaces: selectFolderWorkspaces(state),
    projectGroups: allProjectGroups
  })
  const { prCache } = selectWorktreeListReviewCacheInputs(
    state,
    state.groupBy,
    state.worktreeCardProperties
  )

  const repoMap = getIndexedRepoMap(state.repos)
  const worktreesByRepo = selectWorktreesByRepo(state)
  const hiddenProjects = indexHiddenProjects(state.repos, defaultHostId)
  const teamSources = projectWindowScope ? null : readWorkspaceTeamSources(state.repos)
  const effectiveRepos = projectWindowScope
    ? filterReposForProjectWindow(state.repos, projectWindowScope)
    : teamSources
      ? state.repos.filter((repo) => teamSources.has(repoTeamSourceKey(repo)))
      : state.repos
  const projectGroups = teamSources
    ? projectGroupsForWorkspaceTeam(allProjectGroups, effectiveRepos, defaultHostId)
    : scopedProjectGroups
  const effectiveFilterRepoIds = projectWindowScope ? [] : state.filterRepoIds
  const effectiveCollapsedGroups = projectWindowScope
    ? filterCollapsedGroupsForProjectWindow(state.collapsedGroups)
    : state.collapsedGroups
  const hostVisibleRepos = filterReposForVisibleHosts(
    effectiveRepos,
    visibleHostIdSet,
    defaultHostId
  )
  const visibleRepos =
    !projectWindowScope && poppedOutFilter
      ? withoutPoppedOutRepos(
          hostVisibleRepos,
          poppedOutFilter.hidePoppedOutWorkspaces,
          poppedOutFilter.windowOwnership,
          defaultHostId,
          poppedOutFilter.thisWindowKey
        )
      : hostVisibleRepos
  const worktreeMap = getIndexedWorktreeMap(worktreesByRepo)
  const detectedWorktreesByRepo = selectDetectedWorktreesByRepo(state)
  const projectScopedWindow = Boolean(projectWindowScope)
  // #1134: a hidden directory still hides its bound trees; derive the scope from bindings.
  const versions =
    !projectScopedWindow && showsWorkbenchVersionDirectory(state.settings)
      ? getVersionSidebarProjection()
      : canHideWorkbenchVersionBoundTrees(projectScopedWindow)
        ? collectVersionDirectoryHiddenScope(visibleWorktrees, detectedWorktreesByRepo)
        : undefined
  const repoOf = createHostScopedRepoOf(state.repos, repoMap)
  const scoped = scopeWorktreesForVersionSidebar({
    versions,
    filteredWorktrees: teamSources
      ? visibleWorktrees.filter((worktree) =>
          worktreeMatchesWorkspaceTeam(worktree, repoOf(worktree), defaultHostId, teamSources)
        )
      : visibleWorktrees,
    worktreeLineageById: state.worktreeLineageById,
    worktreeMap
  })
  // The mounted list's notice inputs: their rows decide which host sections exist.
  const noticeInputs = {
    repos: visibleRepos,
    detectedWorktreesByRepo: scopeDetectedWorktreesForVersionSidebar(
      detectedWorktreesByRepo,
      versions
    ),
    filterRepoIds: getExternalWorktreeNoticeFilterRepoIds(effectiveFilterRepoIds, effectiveRepos),
    settings: state.settings,
    visibilityDefaultsByHost: state.worktreeVisibilityDefaultsByHost
  }
  const plan = planSidebarRows({
    repoOfWorktree: repoOf,
    groupBy: state.groupBy,
    sortBy: state.sortBy,
    worktrees: scoped.visibleWorktrees,
    repoMap,
    repos: state.repos,
    prGroupOf: createSidebarPRGroupReader(repoMap, prCache),
    repoOrder: getLogicalRepoOrderRankById(state.repos.map((repo) => repo.id)),
    workspaceStatuses: selectWorkspaceBoardStatuses(state),
    projectOrderBy: state.projectOrderBy,
    lineageById: state.worktreeLineageById,
    lineageParentIdentities: selectSidebarLineageParentIdentities(state, statuses),
    worktreeMap,
    nestLineage: true,
    projectGroups: projectWindowScope
      ? scopedProjectGroups
      : filterProjectGroupsForVisibleHosts(projectGroups, visibleHostIdSet, defaultHostId),
    // Same empty-project headers as the mounted list.
    placeholderRepoIds: projectWindowScope
      ? new Set<string>()
      : getEmptyProjectPlaceholderRepoIds({
          groupBy: state.groupBy,
          repos: visibleRepos,
          worktreesByRepo,
          visibleWorktrees: scoped.visibleWorktrees,
          filterRepoIds: effectiveFilterRepoIds,
          hiddenProjects,
          pendingVmRepoIds: readHiddenVmCheckouts().repoIds
        }),
    importedWorktreesByRepo: buildImportedWorktreesCardCandidates(noticeInputs),
    newExternalWorktreesInboxByRepo: buildNewExternalWorktreesInboxCandidates(noticeInputs),
    pendingCreations: toPendingCreationRefs(
      selectPendingWorktreeCreationKeys(state.pendingWorktreeCreations)
    ),
    projectGrouping: {
      projects: projection.projects,
      projectHostSetups: projection.setups,
      groupingSettings: getProjectGroupingSettings(state.settings)
    },
    folderWorkspaces: projectWindowScope
      ? scopedFolderWorkspaces
      : withoutPoppedOutFolderWorkspaces(
          filterFolderWorkspacesForSidebar(
            teamSources ? [] : selectFolderWorkspaces(state),
            projectGroups,
            visibleHostIdSet,
            defaultHostId,
            state.hideWorkspacesFromOtherDevices
              ? getPairedDeviceIdsByEnvironment(state.runtimeEnvironments, statuses)
              : EMPTY_PAIRED_DEVICE_IDS_BY_ENVIRONMENT,
            state.repos,
            state
          ),
          poppedOutFilter?.hidePoppedOutWorkspaces,
          poppedOutFilter?.windowOwnership,
          poppedOutFilter?.thisWindowKey
        ),
    // Why no hostLabelById: it only feeds display-only host context labels, never row order.
    defaultHostId,
    pinnedDisplayPolicy,
    pinnedOnlyIdentities: scoped.pinnedOnlyIdentities,
    filterRepoIds: effectiveFilterRepoIds,
    hiddenProjects
  })

  // Host sections and explicit single-host views need the same host registry as the mounted list.
  const hostGrouping = projectWindowScope
    ? undefined
    : getWorkbenchWorkspaceHostGrouping(state.settings)
  const hostScoped =
    !projectWindowScope && usesSidebarHostSectionCollapse({ ...state, hostGrouping })
  // Same collapse flow as the mounted list, so shortcuts never target a row it hides.
  return hostScoped || hostGrouping
    ? renderSidebarFeedRows(
        {
          plan,
          hostScoped,
          orderedHostOptions: orderHostSectionOptions(
            buildSidebarHostOptions({
              repos: state.repos,
              sshTargetLabels: state.sshTargetLabels,
              sshConnectionStates: state.sshConnectionStates,
              settings: state.settings,
              runtimeEnvironments: state.runtimeEnvironments,
              runtimeStatusByEnvironmentId: statuses,
              hostLabelOverrides: getHostDisplayLabelOverrides(state.settings),
              wslHostStatuses: state.wslHostStatuses,
              wslHostsEnabled: selectWslHostsServing(state),
              wslHostServerFilesMissing: state.wslHostServerFiles === 'missing',
              ephemeralVmHosts: selectEphemeralVmHostLifecycles(state)
            }),
            state.workspaceHostOrder
          )
        },
        {
          hostGrouping,
          workspaceHostScope: state.workspaceHostScope,
          visibleWorkspaceHostIds: state.visibleWorkspaceHostIds,
          defaultHostId,
          localHostLabel: getLocalExecutionHostLabel()
        },
        effectiveCollapsedGroups
      ).sectionRows
    : plan.render(effectiveCollapsedGroups)
}
