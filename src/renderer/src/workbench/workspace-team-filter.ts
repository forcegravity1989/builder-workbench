import { useEffect, useMemo, useSyncExternalStore } from 'react'
import {
  getRepoExecutionHostId,
  getWorktreeExecutionHostId,
  type ExecutionHostId
} from '../../../shared/execution-host/execution-host'
import type { ProjectGroup } from '../../../shared/project/groups/project-group-types'
import { getProjectGroupExecutionHostIdForRows } from '../../../shared/sidebar-list/hosts/host-filtering'
import type { Worktree } from '../../../shared/worktree/types'
import type { Repo } from '../../../shared/repository/repo-types'
import { isWorkbenchShell } from './is-workbench-shell'
import { rememberedTeamBindings, useTeamBindings } from './team-hosts'
import { sharedProjectId } from '../../../shared/workbench/team-project'
import {
  restoreProjectPreview,
  sharedProjectVersions,
  useEmptyFolderSources,
  useNavigableProjectVersions,
  useProjectAddresses
} from './shared-project-versions'
import {
  linkedProjectSource,
  workspaceTeamScope,
  teamProjectSourceKey
} from './team-project-sources'
import {
  useTeamDirectorySnapshots,
  type TeamDirectorySnapshot
} from './use-team-directory-snapshots'

let workspaceTeam = 'all'
type TeamInputs = Parameters<typeof workspaceTeamScope>
let lastSnapshot:
  | {
      team: TeamDirectorySnapshot
      projects: TeamInputs[2]
      addresses: TeamInputs[3]
      folders: TeamInputs[4]
    }
  | undefined
const listeners = new Set<() => void>()

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function setWorkspaceTeam(team: string): void {
  workspaceTeam = team
  listeners.forEach((listener) => listener())
}

export function useWorkspaceTeam() {
  const selected = useSyncExternalStore(subscribe, () => workspaceTeam)
  const bindings = useTeamBindings()
  const teams = isWorkbenchShell() ? bindings : []
  return { teams, selected: teams.some(({ groupId }) => groupId === selected) ? selected : 'all' }
}

export function readWorkspaceTeamSources(repos: readonly Repo[]): Set<string> | null {
  if (!isWorkbenchShell() || workspaceTeam === 'all') {
    return null
  }
  const binding = rememberedTeamBindings().find(({ groupId }) => groupId === workspaceTeam)
  if (!binding) {
    return null
  }
  return lastSnapshot?.team.binding.groupId === binding.groupId &&
    lastSnapshot.team.binding.spaceId === binding.spaceId
    ? workspaceTeamScope(
        lastSnapshot.team,
        repos,
        lastSnapshot.projects,
        lastSnapshot.addresses,
        lastSnapshot.folders
      ).sources
    : new Set()
}

export function projectGroupsForWorkspaceTeam(
  groups: readonly ProjectGroup[],
  repos: readonly Repo[],
  defaultHostId: ExecutionHostId
): ProjectGroup[] {
  const groupsByKey = new Map(
    groups.map((group) => [
      teamProjectSourceKey(getProjectGroupExecutionHostIdForRows(group, defaultHostId), group.id),
      group
    ])
  )
  const visible = new Set<ProjectGroup>()
  for (const repo of repos) {
    const hostId = getRepoExecutionHostId(repo)
    let groupId = repo.projectGroupId
    while (groupId) {
      const group = groupsByKey.get(teamProjectSourceKey(hostId, groupId))
      if (!group || visible.has(group)) {
        break
      }
      visible.add(group)
      groupId = group.parentGroupId
    }
  }
  return groups.filter((group) => visible.has(group))
}

export function worktreeMatchesWorkspaceTeam(
  worktree: Worktree,
  repo: Repo | undefined,
  defaultHostId: ExecutionHostId,
  teamSources: Set<string> | null
): boolean {
  return (
    !teamSources ||
    teamSources.has(
      teamProjectSourceKey(
        getWorktreeExecutionHostId(worktree, repo, defaultHostId),
        worktree.repoId
      )
    )
  )
}

export function useWorkspaceTeamSources(repos: readonly Repo[]) {
  const { selected, teams } = useWorkspaceTeam()
  const snapshots = useTeamDirectorySnapshots(selected === 'all')
  const currentBinding = teams.find(({ groupId }) => groupId === selected)
  const team = snapshots?.find(
    ({ binding }) => binding.groupId === selected && binding.spaceId === currentBinding?.spaceId
  )
  const projects = useNavigableProjectVersions()
  const addresses = useProjectAddresses()
  const folders = useEmptyFolderSources()
  // A cold workspace may have no wall card or version directory mounted to load the manifest.
  useEffect(() => {
    for (const entry of team?.directory?.projects ?? []) {
      const id = sharedProjectId(entry.repo_id)
      if (id && !linkedProjectSource(id, addresses, repos).anchorId && !sharedProjectVersions(id)) {
        void restoreProjectPreview(id)
      }
    }
  }, [team, addresses, repos])
  useEffect(() => {
    lastSnapshot = team ? { team, projects, addresses, folders } : undefined
  }, [team, projects, addresses, folders])
  return useMemo(
    () =>
      selected === 'all'
        ? { sources: null, projectIds: null, singles: null }
        : workspaceTeamScope(team, repos, projects, addresses, folders),
    [repos, selected, team, projects, addresses, folders]
  )
}
