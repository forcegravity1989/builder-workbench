import { useMemo } from 'react'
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
  const filterState = useAppStore(selectSidebarFilterState)
  const repos = useAppStore((s) => s.repos)
  const projectOptions = useSidebarProjectFilterOptions()
  const hasProjectSelection = filterState.filterRepoIds.length > 0
  const { listedRepoIds, hiddenRepoIds } = useMemo(() => {
    const listedRepoIds: string[] = []
    const hiddenRepoIds = new Set<string>()
    if (hasProjectSelection) {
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
  }, [filterState.filterRepoIds, hasProjectSelection, projectOptions, repos])
  return useMemo(() => {
    const { activeFilterCount, projectFilterCount, selectedRepoCount } =
      summarizeActiveWorkspaceFilters(
        sidebarWorkspaceRowFilters(filterState),
        listedRepoIds,
        (id) => hiddenRepoIds.has(id)
      )
    return {
      hasAnyFilter: activeFilterCount > 0,
      activeFilterCount,
      showClearProjectFilter:
        projectFilterCount > 0 && (listedRepoIds.length <= 1 || selectedRepoCount === 0)
    }
  }, [filterState, listedRepoIds, hiddenRepoIds])
}
