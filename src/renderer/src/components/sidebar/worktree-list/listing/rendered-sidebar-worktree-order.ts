import {
  getWorkbenchWorkspaceHostGrouping,
  showsWorkbenchVersionDirectory
} from '@/workbench/sidebar-preferences'
import { isWorkbenchShell } from '@/workbench/is-workbench-shell'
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
import { getRenderedWorktreesInSidebarOrder } from '../navigation/worktree-sidebar-row-preference'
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
import { createHostScopedRepoOf } from '../../../../../../shared/sidebar-list/feed/sidebar-feed-index'
import { selectWslHostsServing } from '@/runtime/hosts/wsl/use-wsl-hosts-enabled'
import { selectEphemeralVmHostLifecycles } from '@/store/slices/ephemeral-vm/ephemeral-vm-lifecycle'

/** Replay grouping, pins and collapse for unmounted-list shortcut order without reversing the visible-worktrees dependency. */
export function computeRenderedSidebarWorktrees(
  state: AppState,
  statuses: RuntimeStatuses,
  visibleWorktrees: readonly Worktree[]
): Worktree[] {
  return getRenderedWorktreesInSidebarOrder(
    computeRenderedSidebarRows(state, statuses, visibleWorktrees),
    getPinnedWorktreeDisplayPolicy(state.settings)
  )
}

export function computeRenderedSidebarRows(
  state: AppState,
  statuses: RuntimeStatuses,
  visibleWorktrees: readonly Worktree[]
): HostSectionRow[] {
  const defaultHostId = getSettingsFocusedExecutionHostId(state.settings)
  const pinnedDisplayPolicy = getPinnedWorktreeDisplayPolicy(state.settings)
  const projection = getProjectHostSetupProjectionFromState(state)
  const visibleHostIdSet = getVisibleSidebarHostIdSet(
    state.visibleWorkspaceHostIds,
    state.workspaceHostScope
  )
  const projectGroups = state.projectGroups ?? []
  const { prCache } = selectWorktreeListReviewCacheInputs(
    state,
    state.groupBy,
    state.worktreeCardProperties
  )

  const repoMap = getIndexedRepoMap(state.repos)
  const worktreesByRepo = selectWorktreesByRepo(state)
  const hiddenProjects = indexHiddenProjects(state.repos, defaultHostId)
  const visibleRepos = filterReposForVisibleHosts(state.repos, visibleHostIdSet, defaultHostId)
  const worktreeMap = getIndexedWorktreeMap(worktreesByRepo)
  const detectedWorktreesByRepo = selectDetectedWorktreesByRepo(state)
  // #1134: a hidden directory still hides its bound trees; derive the scope from bindings.
  // Non-Workbench shells have no directory or switch to recover it: keep native listing.
  const versions = showsWorkbenchVersionDirectory(state.settings)
    ? getVersionSidebarProjection()
    : isWorkbenchShell()
      ? collectVersionDirectoryHiddenScope(visibleWorktrees, detectedWorktreesByRepo)
      : undefined
  const scoped = scopeWorktreesForVersionSidebar({
    versions,
    filteredWorktrees: visibleWorktrees,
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
    filterRepoIds: getExternalWorktreeNoticeFilterRepoIds(state.filterRepoIds, state.repos),
    settings: state.settings,
    visibilityDefaultsByHost: state.worktreeVisibilityDefaultsByHost
  }
  const plan = planSidebarRows({
    groupBy: state.groupBy,
    sortBy: state.sortBy,
    worktrees: scoped.visibleWorktrees,
    repoMap,
    repoOfWorktree: createHostScopedRepoOf(state.repos, repoMap),
    prGroupOf: createSidebarPRGroupReader(repoMap, prCache),
    repoOrder: getLogicalRepoOrderRankById(state.repos.map((repo) => repo.id)),
    workspaceStatuses: selectWorkspaceBoardStatuses(state),
    projectOrderBy: state.projectOrderBy,
    lineageById: state.worktreeLineageById,
    lineageParentIdentities: selectSidebarLineageParentIdentities(state, statuses),
    worktreeMap,
    nestLineage: true,
    projectGroups: filterProjectGroupsForVisibleHosts(
      projectGroups,
      visibleHostIdSet,
      defaultHostId
    ),
    // Same empty-project headers as the mounted list.
    placeholderRepoIds: getEmptyProjectPlaceholderRepoIds({
      groupBy: state.groupBy,
      repos: visibleRepos,
      worktreesByRepo,
      visibleWorktrees: scoped.visibleWorktrees,
      filterRepoIds: state.filterRepoIds,
      hiddenProjects,
      pendingVmRepoIds: readHiddenVmCheckouts().repoIds
    }),
    importedWorktreesByRepo: buildImportedWorktreesCardCandidates(noticeInputs),
    newExternalWorktreesInboxByRepo: buildNewExternalWorktreesInboxCandidates(noticeInputs),
    pendingCreations: toPendingCreationRefs(
      selectPendingWorktreeCreationKeys(state.pendingWorktreeCreations)
    ),
    projectGrouping: { projects: projection.projects, projectHostSetups: projection.setups },
    folderWorkspaces: filterFolderWorkspacesForSidebar(
      selectFolderWorkspaces(state),
      projectGroups,
      visibleHostIdSet,
      defaultHostId,
      state.hideWorkspacesFromOtherDevices
        ? getPairedDeviceIdsByEnvironment(state.runtimeEnvironments, statuses)
        : EMPTY_PAIRED_DEVICE_IDS_BY_ENVIRONMENT,
      state.repos,
      state
    ),
    // Why no hostLabelById: it only feeds display-only host context labels, never row order.
    defaultHostId,
    pinnedDisplayPolicy,
    pinnedOnlyIdentities: scoped.pinnedOnlyIdentities,
    filterRepoIds: state.filterRepoIds,
    hiddenProjects
  })

  // Host sections and explicit single-host views need the same host registry as the mounted list.
  const hostGrouping = getWorkbenchWorkspaceHostGrouping(state.settings)
  const hostScoped = usesSidebarHostSectionCollapse({ ...state, hostGrouping })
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
        state.collapsedGroups
      ).sectionRows
    : plan.render(state.collapsedGroups)
}

export function computeRenderedSidebarWorktreeOrder(
  state: AppState,
  statuses: RuntimeStatuses,
  visibleWorktrees: readonly Worktree[]
): string[] {
  return Array.from(
    new Set(
      computeRenderedSidebarWorktrees(state, statuses, visibleWorktrees).map(
        (worktree) => worktree.id
      )
    )
  )
}
