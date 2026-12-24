import { useEffect } from 'react'
import { pairedProjectId, isWallRowHostCurrent } from './workbench-wall-projects'
import { sharedProjectId } from '../../../shared/workbench/team-project'
import type { TeamDirectorySnapshot } from './use-team-directory-snapshots'
import type { Repo } from '../../../shared/repository/repo-types'
import { getRepoExecutionHostId } from '../../../shared/execution-host/execution-host'
import {
  pruneProjectPreviews,
  editableProjectId,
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
export function useWallProjectLinks(
  repos: readonly Repo[],
  teams: readonly TeamDirectorySnapshot[] | undefined,
  environments: readonly { id: string }[],
  location: string,
  type: string
) {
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
  const shared = new Map<
    string,
    { id: string; key: string; name: string; section: string; anchor?: Repo; hosts: Repo[] }
  >()
  const registered = new Set<string>()
  const catalog = { environmentIds: new Set(environments.map((environment) => environment.id)) }
  const paired = new Map<string, Repo[]>()
  for (const repo of repos) {
    const remote = pairedProjectId(repo)
    if (remote && isWallRowHostCurrent(repo, catalog)) {
      const hosts = paired.get(remote) ?? []
      if (!hosts.some((row) => getRepoExecutionHostId(row) === getRepoExecutionHostId(repo))) {
        paired.set(remote, [...hosts, repo])
      }
    }
  }
  const projectFor = (remote: string) => {
    const anchor = anchorFor(remote)
    const id =
      anchor || byId.get(remote)?.startsWith('shared:') ? editableProjectId(remote) : remote
    return { anchor, id, hosts: paired.get(remote) ?? [] }
  }
  for (const team of teams ?? []) {
    for (const item of team.directory?.projects ?? []) {
      const remote = sharedProjectId(item.repo_id)
      if (!remote) {
        continue
      }
      const { anchor, id, hosts } = projectFor(remote)
      registered.add(id)
      const key = `${team.binding.groupId}:${remote}`
      shared.set(key, {
        key,
        id,
        name: item.name ?? '团队项目',
        section: team.binding.groupId,
        anchor,
        hosts
      })
    }
  }
  for (const [remote, hosts] of paired) {
    const project = projectFor(remote)
    if (registered.has(project.id)) {
      continue
    }
    registered.add(project.id)
    shared.set(remote, { ...project, key: remote, name: hosts[0].displayName, section: 'team' })
  }
  const discovered = teams && JSON.stringify([...registered])
  useEffect(() => {
    if (discovered) {
      pruneProjectPreviews(new Set<string>(JSON.parse(discovered)))
    }
  }, [discovered])
  // Keep a local copy accessible after the team entry is removed.
  for (const project of projects) {
    if (project.virtual && !registered.has(project.id)) {
      shared.set(project.id, {
        key: project.id,
        id: project.id,
        name: project.name,
        section: 'personal',
        hosts: []
      })
    }
  }
  const sharedRows = [...shared.values()].filter(
    (row) =>
      (type === 'all' || (row.section === 'personal') === (type === 'personal')) &&
      (location !== 'local' || row.id.startsWith('local:') || byProject.get(row.id)?.length) &&
      (location !== 'remote' || row.hosts.length > 0 || !row.id.startsWith('local:'))
  )
  return {
    byProject,
    folderSources,
    sharedRows,
    hasShared: shared.size > 0
  }
}
