import {
  getRepoExecutionHostId,
  toRuntimeExecutionHostId,
  type ExecutionHostId
} from '../../../shared/execution-host/execution-host'
import type { Repo } from '../../../shared/repository/repo-types'
import { projectExecutionRepos, sharedProjectId } from '../../../shared/workbench/team-project'
import { pairedProjectId } from './workbench-wall-projects'
import type { SharedProjectVersions } from './shared-project-versions'
import type { TeamDirectorySnapshot } from './use-team-directory-snapshots'

export function teamProjectSourceKey(hostId: ExecutionHostId, repoId: string): string {
  return JSON.stringify([hostId, repoId])
}

export function matchTeamProjectSources(
  team: TeamDirectorySnapshot,
  repos: readonly Repo[]
): Set<string> {
  const registered = new Map<string, Set<string>>()
  const legacyIdentities = new Set<string>()
  for (const { source, repo_id } of team.directory?.projects ?? []) {
    if (!source) {
      legacyIdentities.add(repo_id)
      continue
    }
    const hostIds: ExecutionHostId[] =
      source.member_id === team.currentMemberId
        ? ['local']
        : (team.environmentIdsByMember?.[source.member_id] ?? []).map(toRuntimeExecutionHostId)
    for (const hostId of hostIds) {
      const key = teamProjectSourceKey(hostId, source.local_repo_id)
      const identities = registered.get(key) ?? new Set<string>()
      identities.add(repo_id)
      registered.set(key, identities)
    }
  }
  const groupHosts = new Set<ExecutionHostId>(
    Object.values(team.environmentIdsByMember ?? {})
      .flat()
      .map(toRuntimeExecutionHostId)
  )
  if (team.currentMemberId) {
    groupHosts.add('local')
  }
  return new Set(
    repos.flatMap((repo) => {
      const identity = repo.gitRemoteIdentity?.canonicalKey
      const hostId = getRepoExecutionHostId(repo)
      const key = teamProjectSourceKey(hostId, repo.id)
      const legacyMatch =
        repo.projectVisibility === 'team' &&
        groupHosts.has(hostId) &&
        legacyIdentities.has(identity ?? '')
      return identity && (registered.get(key)?.has(identity) || legacyMatch) ? [key] : []
    })
  )
}

export function repoTeamSourceKey(repo: Repo): string {
  return teamProjectSourceKey(getRepoExecutionHostId(repo), repo.id)
}

// A saved address survives removal of its folder. Only a live local project can replace a preview.
export function linkedProjectSource(
  id: string,
  addresses: ReadonlyMap<string, string>,
  repos: readonly Repo[]
) {
  const address = addresses.get(id)
  const anchor = address
    ? repos.find(
        (row) =>
          row.id === address &&
          row.kind === 'folder' &&
          !row.projectGroupId &&
          getRepoExecutionHostId(row) === 'local'
      )
    : undefined
  return { anchor, anchorId: anchor?.id ?? (address === `shared:${id}` ? address : undefined) }
}

// Directory membership scopes navigation only. It must not create a registration for a member repo.
export function workspaceTeamScope(
  team: TeamDirectorySnapshot | undefined,
  repos: readonly Repo[],
  projects: readonly Pick<SharedProjectVersions, 'id' | 'repositories' | 'validUntil'>[],
  addresses: ReadonlyMap<string, string>,
  folderSources: ReadonlyMap<string, string>
) {
  const singles = team ? matchTeamProjectSources(team, repos) : new Set<string>()
  const sources = new Set(singles)
  const projectIds = new Set<string>()
  const anchors = new Set<string>()
  for (const entry of team?.directory?.projects ?? []) {
    const id = sharedProjectId(entry.repo_id)
    if (!id) {
      continue
    }
    projectIds.add(id)
    const { anchorId } = linkedProjectSource(id, addresses, repos)
    if (anchorId) {
      anchors.add(anchorId)
      projectIds.add(`local:${anchorId}`)
    }
  }
  for (const row of repos) {
    const remote = pairedProjectId(row)
    if (remote && projectIds.has(remote)) {
      sources.add(repoTeamSourceKey(row))
    }
    if (row.kind === 'folder' && !row.projectGroupId && getRepoExecutionHostId(row) === 'local') {
      const alias = folderSources.get(row.id)
      if (anchors.has(row.id) || (alias && projectIds.has(alias))) {
        sources.add(repoTeamSourceKey(row))
      }
    }
  }
  for (const project of projects) {
    if (!projectIds.has(project.id) || !(project.validUntil > Date.now())) {
      continue
    }
    for (const member of projectExecutionRepos(project, repos)) {
      sources.add(repoTeamSourceKey(member))
    }
  }
  return { sources, projectIds, singles }
}
