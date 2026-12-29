import {
  getRepoExecutionHostId,
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../../../../shared/execution-host/execution-host'
import {
  userManagedRepos,
  withoutHiddenRepos
} from '../../../../../../shared/project/catalog/hidden-projects'
import type { ProjectGroupingIndex } from '../../../../../../shared/sidebar-list/sections/project-section-grouping'
import {
  getRepoDisplayLabelKey,
  getRepoDisplayLabelsByPath
} from '../../../../../../shared/repository/appearance/repo-display-labels'
import { projectSections } from '../../../../workbench/project-sections'
import { repoTeamSourceKey } from '../../../../workbench/team-project-sources'
import type { Repo } from '../../../../../../shared/repository/repo-types'
import { filterReposForVisibleHosts } from '../../../../../../shared/sidebar-list/hosts/host-filtering'
import { dedupeWallRows, isWallRowVisible } from '../../../../workbench/workbench-wall-projects'

export type SidebarProjectFilterOption = {
  /** Stable identifier for React keys and cmdk selection. */
  key: string
  /** Preferred representative repo (local host first, then first visible registration). */
  repo: Repo
  displayName: string
  /** Selectable repo IDs across hosts within the current team scope. */
  repoIds: string[]
  /** A selection made before switching teams may also contain hidden copies. */
  removalRepoIds?: string[]
  /** Repo IDs present on the currently visible hosts. */
  visibleRepoIds: string[]
  /** Unique repo paths across visible hosts for search matching. */
  paths: string[]
}

export type BuildSidebarProjectFilterOptionsArgs = {
  repos: readonly Repo[]
  teamSources?: ReadonlySet<string> | null
  index?: ProjectGroupingIndex | null
  hostLabel?: (id: ExecutionHostId) => string
  includeHidden?: boolean
  visibleHostIdSet: ReadonlySet<ExecutionHostId> | null
  defaultHostId: ExecutionHostId
  /** Active runtime environment IDs when hydrated; null skips unpaired-host filtering. */
  environmentIds?: ReadonlySet<string> | null
}

export function buildSidebarProjectFilterOptions({
  repos,
  teamSources,
  index,
  hostLabel,
  includeHidden = false,
  visibleHostIdSet,
  defaultHostId,
  environmentIds = null
}: BuildSidebarProjectFilterOptionsArgs): SidebarProjectFilterOption[] {
  const unhidden = includeHidden ? userManagedRepos(repos) : withoutHiddenRepos(repos)
  const hosts = environmentIds ? { environmentIds } : null

  const wallRepos = dedupeWallRows(unhidden.filter(isWallRowVisible), hosts)
  const order = new Map(wallRepos.map((row, i) => [row, i]))
  const options: SidebarProjectFilterOption[] = []
  for (const { key, rows } of projectSections(wallRepos, index)) {
    const selectable = teamSources
      ? rows.filter((row) => teamSources.has(repoTeamSourceKey(row)))
      : rows
    const visibleRows = filterReposForVisibleHosts(selectable, visibleHostIdSet, defaultHostId)
    if (visibleRows.length === 0) {
      continue
    }
    const preferred =
      visibleRows.find((repo) => getRepoExecutionHostId(repo) === LOCAL_EXECUTION_HOST_ID) ??
      visibleRows[0]
    order.set(preferred, order.get(visibleRows[0])!)
    options.push({
      key,
      repo: preferred,
      displayName: preferred.displayName,
      repoIds: [...new Set(selectable.map((repo) => repo.id))],
      removalRepoIds: selectable.length < rows.length ? rows.map((repo) => repo.id) : undefined,
      visibleRepoIds: [...new Set(visibleRows.map((repo) => repo.id))],
      paths: [...new Set(visibleRows.map((repo) => repo.path).filter(Boolean))]
    })
  }
  const labels = getRepoDisplayLabelsByPath(options.map((option) => option.repo))
  const names = new Map<string, number>()
  const byHost = new Map<string, number>()
  for (const option of options) {
    option.displayName = labels.get(getRepoDisplayLabelKey(option.repo)) ?? option.displayName
    names.set(option.displayName, (names.get(option.displayName) ?? 0) + 1)
    const key = JSON.stringify([getRepoExecutionHostId(option.repo), option.displayName])
    byHost.set(key, (byHost.get(key) ?? 0) + 1)
  }
  for (const option of options) {
    if (names.get(option.displayName)! > 1) {
      const host = getRepoExecutionHostId(option.repo)
      const sameHost = byHost.get(JSON.stringify([host, option.displayName]))! > 1
      const suffix = [hostLabel?.(host), sameHost && option.repo.path].filter(Boolean).join(' · ')
      if (suffix) {
        option.displayName += ` · ${suffix}`
      }
    }
  }
  return options.sort((a, b) => order.get(a.repo)! - order.get(b.repo)!)
}

export function isProjectFilterOptionSelected(
  option: Pick<SidebarProjectFilterOption, 'repoIds'>,
  filterRepoIdSet: ReadonlySet<string>
): boolean {
  return option.repoIds.some((id) => filterRepoIdSet.has(id))
}

export function selectProjectFilterOption(
  filterRepoIds: readonly string[],
  option: Pick<SidebarProjectFilterOption, 'repoIds'>
): string[] {
  return [...new Set([...filterRepoIds, ...option.repoIds])]
}

export function removeProjectFilterOption(
  filterRepoIds: readonly string[],
  option: Pick<SidebarProjectFilterOption, 'repoIds' | 'removalRepoIds'>
): string[] {
  const removeSet = new Set(option.removalRepoIds ?? option.repoIds)
  return filterRepoIds.filter((id) => !removeSet.has(id))
}

export function toggleProjectFilterOption(
  filterRepoIds: readonly string[],
  option: Pick<SidebarProjectFilterOption, 'repoIds' | 'removalRepoIds'>
): string[] {
  const selectedSet = new Set(filterRepoIds)
  return isProjectFilterOptionSelected(option, selectedSet)
    ? removeProjectFilterOption(filterRepoIds, option)
    : selectProjectFilterOption(filterRepoIds, option)
}
