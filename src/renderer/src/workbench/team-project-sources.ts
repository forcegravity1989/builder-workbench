import {
  getRepoExecutionHostId,
  toRuntimeExecutionHostId,
  type ExecutionHostId
} from '../../../shared/execution-host/execution-host'
import type { Repo } from '../../../shared/repository/repo-types'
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
