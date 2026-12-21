import {
  getRepoExecutionHostId,
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../../../../shared/execution-host/execution-host'
import {
  userManagedRepos,
  withoutHiddenRepos
} from '../../../../../../shared/project/catalog/hidden-projects'
import {
  getProjectIdentityKey,
  isHostLocalProjectId
} from '../../../../../../shared/project/host-setup/project-host-setup-projection'
import type { Repo } from '../../../../../../shared/repository/repo-types'
import { filterReposForVisibleHosts } from '../../../../../../shared/sidebar-list/hosts/host-filtering'
import {
  isWallRowHostCurrent,
  isWallRowVisible
} from '../../../../workbench/workbench-wall-projects'

export type SidebarProjectFilterOption = {
  /** Stable identifier for React keys and cmdk selection. */
  key: string
  /** Preferred representative repo (local host first, then first visible registration). */
  repo: Repo
  displayName: string
  /** All wall-visible repo IDs across hosts belonging to this merged project. */
  repoIds: string[]
  /** Repo IDs present on the currently visible hosts. */
  visibleRepoIds: string[]
  /** Unique repo paths across visible hosts for search matching. */
  paths: string[]
}

export type BuildSidebarProjectFilterOptionsArgs = {
  repos: readonly Repo[]
  includeHidden?: boolean
  visibleHostIdSet: ReadonlySet<ExecutionHostId> | null
  defaultHostId: ExecutionHostId
  /** Active runtime environment IDs when hydrated; null skips unpaired-host filtering. */
  environmentIds?: ReadonlySet<string> | null
}

function rowKey(repo: Repo): string {
  return `${getRepoExecutionHostId(repo)}::${repo.id}`
}

function normalizedDisplayName(repo: Repo): string {
  return repo.displayName.trim().toLocaleLowerCase()
}

function sharedProjectIdentity(repo: Repo): string | null {
  const key = getProjectIdentityKey(repo)
  return isHostLocalProjectId(key) ? null : key
}

function createUnionFind() {
  const parent = new Map<string, string>()
  const find = (key: string): string => {
    let root = key
    while ((parent.get(root) ?? root) !== root) {
      root = parent.get(root)!
    }
    let cursor = key
    while ((parent.get(cursor) ?? cursor) !== cursor) {
      const next = parent.get(cursor)!
      parent.set(cursor, root)
      cursor = next
    }
    return root
  }
  const union = (a: string, b: string): void => {
    const ra = find(a)
    const rb = find(b)
    if (ra === rb) {
      return
    }
    if (ra < rb) {
      parent.set(rb, ra)
    } else {
      parent.set(ra, rb)
    }
  }
  return { find, union }
}

/**
 * Build deduplicated project filter options aligned with project wall visibility
 * and the active host scope (`visibleWorkspaceHostIds` / `workspaceHostScope`).
 */
export function buildSidebarProjectFilterOptions({
  repos,
  includeHidden = false,
  visibleHostIdSet,
  defaultHostId,
  environmentIds = null
}: BuildSidebarProjectFilterOptionsArgs): SidebarProjectFilterOption[] {
  const unhidden = includeHidden ? userManagedRepos(repos) : withoutHiddenRepos(repos)
  const hosts = environmentIds ? { environmentIds } : null

  const seenRowKeys = new Set<string>()
  const wallRepos: Repo[] = []
  for (const repo of unhidden) {
    if (!isWallRowVisible(repo)) {
      continue
    }
    if (hosts && !isWallRowHostCurrent(repo, hosts)) {
      continue
    }
    const key = rowKey(repo)
    if (seenRowKeys.has(key)) {
      continue
    }
    seenRowKeys.add(key)
    wallRepos.push(repo)
  }

  if (wallRepos.length === 0) {
    return []
  }

  const indexByRowKey = new Map<string, number>()
  wallRepos.forEach((repo, index) => indexByRowKey.set(rowKey(repo), index))

  const uf = createUnionFind()
  for (const repo of wallRepos) {
    uf.find(rowKey(repo))
  }

  // Merge repos that share a cross-host remote identity.
  const firstByIdentity = new Map<string, Repo>()
  for (const repo of wallRepos) {
    const identity = sharedProjectIdentity(repo)
    if (!identity) {
      continue
    }
    const prior = firstByIdentity.get(identity)
    if (prior) {
      uf.union(rowKey(prior), rowKey(repo))
    } else {
      firstByIdentity.set(identity, repo)
    }
  }

  // Merge same-name repos across different hosts so cross-host registrations never duplicate.
  const firstByName = new Map<string, Repo>()
  for (const repo of wallRepos) {
    const name = normalizedDisplayName(repo)
    if (!name) {
      continue
    }
    const prior = firstByName.get(name)
    if (prior) {
      if (getRepoExecutionHostId(prior) !== getRepoExecutionHostId(repo)) {
        uf.union(rowKey(prior), rowKey(repo))
      }
    } else {
      firstByName.set(name, repo)
    }
  }

  const components = new Map<string, Repo[]>()
  for (const repo of wallRepos) {
    const root = uf.find(rowKey(repo))
    const bucket = components.get(root)
    if (bucket) {
      bucket.push(repo)
    } else {
      components.set(root, [repo])
    }
  }

  const options: { firstIndex: number; option: SidebarProjectFilterOption }[] = []
  for (const componentRows of components.values()) {
    const visibleRows = filterReposForVisibleHosts(componentRows, visibleHostIdSet, defaultHostId)
    if (visibleRows.length === 0) {
      continue
    }
    const preferred =
      visibleRows.find((repo) => getRepoExecutionHostId(repo) === LOCAL_EXECUTION_HOST_ID) ??
      visibleRows[0]
    const repoIds = [...new Set(componentRows.map((repo) => repo.id))]
    const visibleRepoIds = [...new Set(visibleRows.map((repo) => repo.id))]
    const paths = [...new Set(visibleRows.map((repo) => repo.path).filter(Boolean))]
    const firstIndex = Math.min(
      ...visibleRows.map((repo) => indexByRowKey.get(rowKey(repo)) ?? Number.MAX_SAFE_INTEGER)
    )
    options.push({
      firstIndex,
      option: {
        key: preferred.id,
        repo: preferred,
        displayName: preferred.displayName,
        repoIds,
        visibleRepoIds,
        paths
      }
    })
  }

  options.sort((a, b) => a.firstIndex - b.firstIndex)
  return options.map((entry) => entry.option)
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
  option: Pick<SidebarProjectFilterOption, 'repoIds'>
): string[] {
  const removeSet = new Set(option.repoIds)
  return filterRepoIds.filter((id) => !removeSet.has(id))
}

export function toggleProjectFilterOption(
  filterRepoIds: readonly string[],
  option: Pick<SidebarProjectFilterOption, 'repoIds'>
): string[] {
  const selectedSet = new Set(filterRepoIds)
  return isProjectFilterOptionSelected(option, selectedSet)
    ? removeProjectFilterOption(filterRepoIds, option)
    : selectProjectFilterOption(filterRepoIds, option)
}
