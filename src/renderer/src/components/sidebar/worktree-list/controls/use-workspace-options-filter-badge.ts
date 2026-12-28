import { useMemo } from 'react'
import {
  canHidePoppedOut,
  isProjectWindow,
  isSingleWorkspaceWindow
} from '@/lib/workspace/ownership/window-ownership-client'
import { useAppStore } from '@/store'
import { summarizeActiveWorkspaceFilters } from '../../../../../../shared/workspace-view/workspace-row-filters'
import { isRepoHidden } from '../../../../../../shared/project/catalog/hidden-projects'
import { selectSidebarFilterState, sidebarWorkspaceRowFilters } from './sidebar-filter-actions'
import { useSidebarProjectFilterOptions } from './use-sidebar-project-filter-options'

export function useWorkspaceOptionsFilterBadge(): {
  hasAnyFilter: boolean
  activeFilterCount: number
  showClearProjectFilter: boolean
} {
  const projectScoped = isProjectWindow() || isSingleWorkspaceWindow()
  const canHide = canHidePoppedOut()
  const filterState = useAppStore(selectSidebarFilterState)
  const repos = useAppStore((s) => (!projectScoped && s.filterRepoIds.length > 0 ? s.repos : null))
  const projectOptions = useSidebarProjectFilterOptions()
  const { listedRepoIds, hiddenRepoIds } = useMemo(() => {
    const listedRepoIds: string[] = []
    const hiddenRepoIds = new Set<string>()
    if (repos) {
      const filterRepoIdSet = new Set(filterState.filterRepoIds)
      for (const option of projectOptions) {
        const matchedId = option.repoIds.find((id) => filterRepoIdSet.has(id))
        listedRepoIds.push(matchedId ?? option.repo.id)
      }
      const unhiddenRepoIds = new Set<string>()
      for (const repo of repos) {
        if (isRepoHidden(repo)) {
          hiddenRepoIds.add(repo.id)
        } else {
          unhiddenRepoIds.add(repo.id)
        }
      }
      if (hiddenRepoIds.size > 0) {
        // A project ID is fully hidden only when every registration is hidden.
        for (const id of unhiddenRepoIds) {
          hiddenRepoIds.delete(id)
        }
      }
    }
    return { listedRepoIds, hiddenRepoIds }
  }, [filterState.filterRepoIds, projectOptions, repos])
  return useMemo(() => {
    const { activeFilterCount, showClearProjectFilter } = summarizeActiveWorkspaceFilters(
      sidebarWorkspaceRowFilters(filterState, { ignoreProjectAndHost: projectScoped }),
      listedRepoIds,
      (id) => hiddenRepoIds.has(id)
    )
    const poppedOutCount = canHide && filterState.hidePoppedOutWorkspaces === true ? 1 : 0
    const totalActiveFilterCount = activeFilterCount + poppedOutCount
    return {
      hasAnyFilter: totalActiveFilterCount > 0,
      activeFilterCount: totalActiveFilterCount,
      showClearProjectFilter: !projectScoped && showClearProjectFilter
    }
  }, [canHide, filterState, listedRepoIds, hiddenRepoIds, projectScoped])
}
