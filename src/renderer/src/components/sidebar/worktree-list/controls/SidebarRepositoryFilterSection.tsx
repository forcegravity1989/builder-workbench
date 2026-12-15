import React, { useCallback, useMemo } from 'react'
import { useAppStore } from '@/store'
import {
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger
} from '@/components/ui/dropdown-menu'
import { SidebarProjectFilterPanel } from './SidebarProjectFilterPanel'
import type { ExecutionHostId } from '../../../../../../shared/execution-host/execution-host'
import { translate } from '@/i18n/i18n'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { useUiLanguageRevision } from '@/i18n/use-ui-language-revision'
import {
  isProjectFilterOptionSelected,
  removeProjectFilterOption,
  selectProjectFilterOption,
  type SidebarProjectFilterOption
} from './sidebar-project-filter-options'
import { useSidebarProjectFilterOptions } from './use-sidebar-project-filter-options'

function getProjectFilterVisibilityLabel(
  {
    selectedCount,
    selectedOptions
  }: {
    selectedCount: number
    selectedOptions: readonly SidebarProjectFilterOption[]
  },
  t: Translate = translate
): string {
  if (selectedCount === 0) {
    return t('auto.components.sidebar.SidebarRepositoryFilterSection.allProjects', 'All projects')
  }
  if (selectedCount === 1 && selectedOptions[0]) {
    return selectedOptions[0].displayName
  }
  return t(
    'auto.components.sidebar.SidebarRepositoryFilterSection.selectedProjects',
    '{{count}} projects',
    { count: selectedCount, defaultValue_one: '{{count}} project' }
  )
}

type SidebarRepositoryFilterSectionProps = {
  preserveWorkspaceBoardOpen?: boolean
  // Agents inject their own persisted filter; workspace navigation supplies the defaults.
  filterRepoIds?: readonly string[]
  setFilterRepoIds?: (ids: string[]) => void
  /** Optional host filter override (e.g., Agents scope); undefined uses workspace host scope. */
  visibleHostIds?: readonly ExecutionHostId[] | null
  /** Lists hidden projects too, for views (Agents) that still show their work. */
  includeHidden?: boolean
}

const getAppStoreState = (): ReturnType<typeof useAppStore.getState> => useAppStore.getState()
const EMPTY_STRING_SET: ReadonlySet<string> = new Set()

const SidebarRepositoryFilterSection = React.memo(function SidebarRepositoryFilterSection({
  preserveWorkspaceBoardOpen = false,
  filterRepoIds: filterRepoIdsProp,
  setFilterRepoIds: setFilterRepoIdsProp,
  visibleHostIds,
  includeHidden = false
}: SidebarRepositoryFilterSectionProps) {
  const t = useTranslate()
  useUiLanguageRevision()
  const workspaceFilterRepoIds = useAppStore((s) => s.filterRepoIds)
  const { setFilterRepoIds: setWorkspaceFilterRepoIds } = getAppStoreState()
  const options = useSidebarProjectFilterOptions({ includeHidden, visibleHostIds })
  const filterRepoIds = filterRepoIdsProp ?? workspaceFilterRepoIds
  const setFilterRepoIds = setFilterRepoIdsProp ?? setWorkspaceFilterRepoIds

  const canFilterRepos = options.length > 1
  const filterRepoIdSet = useMemo(
    () => (filterRepoIds.length === 0 ? EMPTY_STRING_SET : new Set(filterRepoIds)),
    [filterRepoIds]
  )
  const selectedOptions = useMemo(
    () => options.filter((option) => isProjectFilterOptionSelected(option, filterRepoIdSet)),
    [options, filterRepoIdSet]
  )
  const availableOptions = useMemo(
    () => options.filter((option) => !isProjectFilterOptionSelected(option, filterRepoIdSet)),
    [options, filterRepoIdSet]
  )
  const selectedCount = selectedOptions.length
  const hasRepoFilter = selectedCount > 0
  const visibilityLabel = getProjectFilterVisibilityLabel({ selectedCount, selectedOptions }, t)

  const handleSelectOption = useCallback(
    (option: SidebarProjectFilterOption) => {
      setFilterRepoIds(selectProjectFilterOption(filterRepoIds, option))
    },
    [filterRepoIds, setFilterRepoIds]
  )

  const handleRemoveOption = useCallback(
    (option: SidebarProjectFilterOption) => {
      setFilterRepoIds(removeProjectFilterOption(filterRepoIds, option))
    },
    [filterRepoIds, setFilterRepoIds]
  )

  const clearRepos = useCallback(() => setFilterRepoIds([]), [setFilterRepoIds])

  if (!canFilterRepos) {
    return null
  }

  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger>
        <span className="flex flex-1 items-center justify-between gap-3">
          <span>
            {t('auto.components.sidebar.SidebarRepositoryFilterSection.7679f0c268', 'Projects')}
          </span>
          <span className="min-w-0 truncate text-[11px] font-medium text-muted-foreground">
            {visibilityLabel}
          </span>
        </span>
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent
        className="w-64"
        data-workspace-board-preserve-open={preserveWorkspaceBoardOpen ? '' : undefined}
      >
        <div className="flex items-center justify-between px-2 py-1">
          <span className="text-[11px] font-semibold text-muted-foreground">
            {t('auto.components.sidebar.SidebarRepositoryFilterSection.7679f0c268', 'Projects')}
            {hasRepoFilter && (
              <span className="ml-1.5 font-medium text-foreground">· {selectedCount}</span>
            )}
          </span>
          <button
            type="button"
            onClick={clearRepos}
            className="rounded-full px-2 py-0.5 text-[11px] font-medium text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-40 disabled:hover:bg-transparent"
            disabled={!hasRepoFilter}
          >
            {t('auto.components.sidebar.SidebarRepositoryFilterSection.d3a9c4cea1', 'Clear')}
          </button>
        </div>

        <SidebarProjectFilterPanel
          availableOptions={availableOptions}
          selectedOptions={selectedOptions}
          hasRepoFilter={hasRepoFilter}
          onSelectOption={handleSelectOption}
          onRemoveOption={handleRemoveOption}
        />
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  )
})

export default SidebarRepositoryFilterSection
