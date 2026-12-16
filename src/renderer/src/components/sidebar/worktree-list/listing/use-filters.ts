import { useCallback } from 'react'
import {
  canHidePoppedOut,
  isProjectWindow,
  isSingleWorkspaceWindow,
  isTabWindow
} from '@/lib/workspace/ownership/window-ownership-client'
import { getWorkspaceMarkerWindowKey } from '@/lib/workspace/ownership/window-ownership-index'
import {
  readWorkspaceTeamSources,
  setWorkspaceTeam,
  useWorkspaceTeam,
  worktreeMatchesWorkspaceTeam
} from '@/workbench/workspace-team-filter'
import { useAppStore } from '@/store'
import { getIndexedRepoMap } from '@/store/repos/repository-catalog-index'
import { createHostScopedRepoOf } from '../../../../../../shared/sidebar-list/feed/sidebar-feed-index'
import {
  selectSidebarFilterState,
  sidebarHasActiveFilters,
  sidebarWorkspaceRowFilters
} from '../controls/sidebar-filter-actions'
import { clearSidebarFiltersKeepingActiveRow } from '../controls/sleeping-workspaces-visibility'
import type { AppState } from '@/store/types'
import {
  readRuntimeStatuses,
  type RuntimeStatuses
} from '@/store/slices/runtime-status/views/runtime-status-owner'
import type { Repo } from '../../../../../../shared/repository/repo-types'
import {
  activeWorkspaceRowFilterKeys,
  type WorkspaceRowFilters
} from '../../../../../../shared/workspace-view/workspace-row-filters'
import { resolveVisibleWorkspaceHostIds } from '../../../../../../shared/workspace-view/workspace-host-visibility'
import type { Worktree } from '../../../../../../shared/worktree/types'
import {
  getFolderWorkspaceHostIdentity,
  projectGroupIdFromRepoId
} from '../../../../../../shared/folder-workspaces/folder-workspace-worktree'
import {
  indexHiddenProjects,
  isRepoHidden,
  withoutHiddenFilterRepoIds
} from '../../../../../../shared/project/catalog/hidden-projects'
import { getWorktreeHostIdentity } from '../../../../../../shared/worktree/host-qualified-identity'
import {
  getWorktreeExecutionHostId,
  getSettingsFocusedExecutionHostId,
  type ExecutionHostId
} from '../../../../../../shared/execution-host/execution-host'
import {
  isAutomationGeneratedWorkspace,
  isCliCreatedWorkspace,
  isDefaultBranchWorkspace,
  isDetachedHeadWorkspace
} from '../../../../../../shared/worktree/visibility/workspace-kinds'
import { getFolderWorkspaceExecutionHostIdForRows } from '../../../../../../shared/sidebar-list/hosts/host-filtering'
import {
  getPairedDeviceIdsByEnvironment,
  isWorkspaceOwnedBySomeoneElse
} from '../../../../../../shared/workspace-view/workspace-creator-visibility'
import { createSleepingSweepHiddenCheck } from './sleeping-sweep-visibility'
import { selectFolderWorkspaces } from '@/store/workspaces/catalog/workspace-record-fields'

export type SidebarWorktreeFilters = ReturnType<typeof useSidebarWorktreeFilters>

type RevealContext = {
  state: AppState
  statuses: RuntimeStatuses
  worktree: Worktree
  repo: Repo | undefined
  targetHostId: ExecutionHostId
}

/** Require every shared filter key to provide a reveal action so new filters cannot omit recovery. */
const REVEAL_WORKSPACE: Record<keyof WorkspaceRowFilters, (context: RevealContext) => void> = {
  filterRepoIds: ({ state, worktree }) => {
    const projectGroupId = projectGroupIdFromRepoId(worktree.repoId)
    if (projectGroupId) {
      const hiddenProjects = indexHiddenProjects(
        state.repos,
        getSettingsFocusedExecutionHostId(state.settings)
      )
      const filterRepoIds = withoutHiddenFilterRepoIds(state.filterRepoIds, hiddenProjects)
      const groupRepos = state.repos.filter(
        (repo) => repo.projectGroupId === projectGroupId && !isRepoHidden(repo)
      )
      if (
        filterRepoIds.length === 0 ||
        groupRepos.some((repo) => filterRepoIds.includes(repo.id))
      ) {
        return
      }
      const [groupRepo] = groupRepos
      if (groupRepo) {
        state.setFilterRepoIds([...state.filterRepoIds, groupRepo.id])
      } else {
        // A group with no repo cannot be selected; clearing removes the only filter hiding it.
        state.setFilterRepoIds([])
      }
      return
    }
    if (!worktree.id.startsWith('folder:') && !state.filterRepoIds.includes(worktree.repoId)) {
      state.setFilterRepoIds([...state.filterRepoIds, worktree.repoId])
    }
  },
  visibleHostIds: ({ state, targetHostId }) => {
    const shown = resolveVisibleWorkspaceHostIds(
      state.visibleWorkspaceHostIds,
      state.workspaceHostScope
    )
    if (shown && !shown.includes(targetHostId)) {
      state.setVisibleWorkspaceHostIds([...shown, targetHostId])
    }
  },
  hideDefaultBranchWorkspace: ({ state, worktree, repo }) => {
    if (isDefaultBranchWorkspace(worktree, repo)) {
      state.setHideDefaultBranchWorkspace(false)
    }
  },
  hideAutomationGeneratedWorkspaces: ({ state, worktree }) => {
    if (isAutomationGeneratedWorkspace(worktree)) {
      state.setHideAutomationGeneratedWorkspaces(false)
    }
  },
  hideCliCreatedWorkspaces: ({ state, worktree }) => {
    if (isCliCreatedWorkspace(worktree)) {
      state.setHideCliCreatedWorkspaces(false)
    }
  },
  hideDetachedHeadWorkspaces: ({ state, worktree }) => {
    if (isDetachedHeadWorkspace(worktree)) {
      state.setHideDetachedHeadWorkspaces(false)
    }
  },
  hideWorkspacesFromOtherDevices: ({ state, statuses, worktree }) => {
    const pairedDeviceIds = getPairedDeviceIdsByEnvironment(state.runtimeEnvironments, statuses)
    if (isWorkspaceOwnedBySomeoneElse(worktree, pairedDeviceIds)) {
      state.setHideWorkspacesFromOtherDevices(false)
    }
  },
  hideSleepingWorkspaces: ({ state, worktree }) => {
    if (createSleepingSweepHiddenCheck(state)(worktree)) {
      state.setShowSleepingWorkspaces(true)
    }
  },
  // Turning the exemption off only narrows; "Hide sleeping" above is what reveals.
  alwaysShowDefaultBranchWorkspace: () => {}
}

function getRevealTargetHostId(state: AppState, worktree: Worktree, repo: Repo | undefined) {
  const defaultHostId = getSettingsFocusedExecutionHostId(state.settings)
  if (worktree.id.startsWith('folder:')) {
    const identity = getWorktreeHostIdentity(worktree)
    const folderWorkspace = selectFolderWorkspaces(state).find(
      (candidate) => getFolderWorkspaceHostIdentity(candidate) === identity
    )
    if (folderWorkspace) {
      return getFolderWorkspaceExecutionHostIdForRows({
        folderWorkspace,
        projectGroup: state.projectGroups.find(
          (candidate) => candidate.id === folderWorkspace.projectGroupId
        ),
        defaultHostId
      })
    }
  }
  return getWorktreeExecutionHostId(worktree, repo, defaultHostId)
}

export function useSidebarWorktreeFilters() {
  const tabWindow = isTabWindow()
  const projectScoped = isProjectWindow() || isSingleWorkspaceWindow()
  const ignorePoppedOut = !canHidePoppedOut()
  const filterState = useAppStore(selectSidebarFilterState)
  const { selected } = useWorkspaceTeam()

  const revealWorkspaceFilters = useCallback(
    (worktree: Worktree) => {
      const state = useAppStore.getState()
      const repo = createHostScopedRepoOf(state.repos, getIndexedRepoMap(state.repos))(worktree)
      if (
        !projectScoped &&
        !worktreeMatchesWorkspaceTeam(
          worktree,
          repo,
          getSettingsFocusedExecutionHostId(state.settings),
          readWorkspaceTeamSources(state.repos)
        )
      ) {
        setWorkspaceTeam('all')
      }
      const targetHostId = getRevealTargetHostId(state, worktree, repo)
      const context = {
        state,
        statuses: readRuntimeStatuses(),
        worktree,
        repo,
        targetHostId
      }
      for (const key of activeWorkspaceRowFilterKeys(
        sidebarWorkspaceRowFilters(state, { ignoreProjectAndHost: projectScoped })
      )) {
        REVEAL_WORKSPACE[key](context)
      }
      if (
        !ignorePoppedOut &&
        state.hidePoppedOutWorkspaces &&
        getWorkspaceMarkerWindowKey(worktree.id, targetHostId) !== null
      ) {
        state.setHidePoppedOutWorkspaces(false)
      }
    },
    [ignorePoppedOut, projectScoped]
  )

  return {
    filterState,
    hasFilters: tabWindow
      ? false
      : (!projectScoped && selected !== 'all') ||
        sidebarHasActiveFilters(filterState, {
          ignoreProjectAndHost: projectScoped,
          ignorePoppedOut
        }),
    clearFilters: () => {
      if (!projectScoped) {
        setWorkspaceTeam('all')
      }
      clearSidebarFiltersKeepingActiveRow()
    },
    revealWorkspaceFilters
  }
}
