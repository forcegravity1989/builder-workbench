import { useMemo } from 'react'
import { useCurrentWindowProjectScope } from '@/lib/workspace/ownership/window-ownership-client'
import { useProjectSectionIndex } from '@/workbench/use-project-section-index'
import { useWorkspaceTeamSources } from '@/workbench/workspace-team-filter'
import { buildWallHostFact } from '@/workbench/wall-host-facts'
import { repoTeamSourceKey } from '@/workbench/team-project-sources'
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
  const index = useProjectSectionIndex()
  const projectWindow = useCurrentWindowProjectScope()
  const { sources } = useWorkspaceTeamSources(repos)
  const team = includeHidden || projectWindow ? null : sources
  const workspaceVisibleHostIds = useAppStore((s) => s.visibleWorkspaceHostIds)
  const workspaceHostScope = useAppStore((s) => s.workspaceHostScope)
  const defaultHostId = useAppStore((s) => getSettingsFocusedExecutionHostId(s.settings))
  const runtimeEnvironments = useAppStore((s) => s.runtimeEnvironments)
  const sshLabels = useAppStore((s) => s.sshTargetLabels)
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
        repos: team ? repos.filter((repo) => team.has(repoTeamSourceKey(repo))) : repos,
        index,
        hostLabel: (id) => buildWallHostFact(id, runtimeEnvironments, new Map(), sshLabels).label,
        includeHidden,
        visibleHostIdSet,
        defaultHostId,
        environmentIds
      }),
    [
      repos,
      index,
      team,
      runtimeEnvironments,
      sshLabels,
      includeHidden,
      visibleHostIdSet,
      defaultHostId,
      environmentIds
    ]
  )
}
