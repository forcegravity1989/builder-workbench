import type { Repo } from '../../../shared/repository/repo-types'
import { getRepoExecutionHostId } from '../../../shared/execution-host/execution-host'
import {
  projectExecutionRepos,
  useProjectAddresses,
  useEmptyFolderSources,
  useSharedProjectVersions
} from './shared-project-versions'

// Match the same authorized name even while filtering has unmounted a card.
export function useWallNameFilter(query: string) {
  const needle = query.trim().toLocaleLowerCase()
  const names = new Map<string, string>()
  const projects = useSharedProjectVersions()
  for (const project of projects) {
    if (needle) {
      names.set(project.id, project.name.toLocaleLowerCase())
    }
  }
  return (name: string, target?: string | Repo) => {
    if (name.toLocaleLowerCase().includes(needle)) {
      return true
    }
    if (typeof target === 'string') {
      return names.get(target)?.includes(needle) ?? false
    }
    if (target?.kind === 'folder' && getRepoExecutionHostId(target) === 'local') {
      return names.get(`local:${target.id}`)?.includes(needle) ?? false
    }
    return false
  }
}

// Use authorized manifests and live Orca rows even when filtering hides a card.
export function useWallProjectLinks(repos: readonly Repo[]) {
  const projects = useSharedProjectVersions()
  const byId = useProjectAddresses()
  const folderSources = useEmptyFolderSources()
  const anchorFor = (id: string) =>
    repos.find(
      (repo) =>
        repo.id === byId.get(id) &&
        repo.kind === 'folder' &&
        getRepoExecutionHostId(repo) === 'local' &&
        !repo.projectGroupId
    )
  const byProject = new Map<string, string[]>()
  for (const project of projects) {
    const ids = projectExecutionRepos(project, repos).map((repo) => repo.id)
    byProject.set(project.id, ids)
  }
  for (const [anchor, id] of folderSources) {
    byProject.get(id)?.push(anchor)
  }
  return { byProject, anchorFor, folderSources }
}
