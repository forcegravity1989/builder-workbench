import { useMemo } from 'react'
import { useAppStore } from '@/store'
import {
  getSettingsFocusedExecutionHostId,
  type ExecutionHostId
} from '../../../../../../shared/execution-host/execution-host'
import { getVisibleSidebarHostIdSet } from '../../../../../../shared/sidebar-list/hosts/host-filtering'
import {
  buildSidebarProjectFilterOptions,
  type SidebarProjectFilterOption
} from './sidebar-project-filter-options'

export function useSidebarProjectFilterOptions({
  includeHidden = false,
  visibleHostIds: visibleHostIdsProp
}: {
  includeHidden?: boolean
  /** Undefined falls back to workspace host visibility; null explicitly means all hosts. */
  visibleHostIds?: readonly ExecutionHostId[] | null
} = {}): SidebarProjectFilterOption[] {
  const repos = useAppStore((s) => s.repos)
  const workspaceVisibleHostIds = useAppStore((s) => s.visibleWorkspaceHostIds)
  const workspaceHostScope = useAppStore((s) => s.workspaceHostScope)
  const defaultHostId = useAppStore((s) => getSettingsFocusedExecutionHostId(s.settings))
  const runtimeEnvironments = useAppStore((s) => s.runtimeEnvironments)
  const runtimeEnvironmentCatalogHydrated = useAppStore((s) => s.runtimeEnvironmentCatalogHydrated)

  const visibleHostIdSet = useMemo(
    () =>
      visibleHostIdsProp !== undefined
        ? visibleHostIdsProp
          ? new Set<ExecutionHostId>(visibleHostIdsProp)
          : null
        : getVisibleSidebarHostIdSet(workspaceVisibleHostIds, workspaceHostScope),
    [visibleHostIdsProp, workspaceVisibleHostIds, workspaceHostScope]
  )

  const environmentIds = useMemo(
    () =>
      runtimeEnvironmentCatalogHydrated || runtimeEnvironments.length > 0
        ? new Set(runtimeEnvironments.map((environment) => environment.id))
        : null,
    [runtimeEnvironmentCatalogHydrated, runtimeEnvironments]
  )

  return useMemo(
    () =>
      buildSidebarProjectFilterOptions({
        repos,
        includeHidden,
        visibleHostIdSet,
        defaultHostId,
        environmentIds
      }),
    [repos, includeHidden, visibleHostIdSet, defaultHostId, environmentIds]
  )
}
