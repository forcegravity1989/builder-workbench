import { useEffect, useMemo, useSyncExternalStore } from 'react'
import {
  getWorktreeExecutionHostId,
  type ExecutionHostId
} from '../../../shared/execution-host/execution-host'
import type { Worktree } from '../../../shared/worktree/types'
import type { Repo } from '../../../shared/repository/repo-types'
import { isWorkbenchShell } from './is-workbench-shell'
import { rememberedTeamBindings, useTeamDirectoryRevision } from './team-hosts'
import { matchTeamProjectSources, teamProjectSourceKey } from './team-project-sources'
import {
  useTeamDirectorySnapshots,
  type TeamDirectorySnapshot
} from './use-team-directory-snapshots'

let workspaceTeam = 'all'
let lastSnapshot: TeamDirectorySnapshot | undefined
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
  useTeamDirectoryRevision()
  const teams = isWorkbenchShell() ? rememberedTeamBindings() : []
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
  return lastSnapshot?.binding.groupId === binding.groupId &&
    lastSnapshot.binding.spaceId === binding.spaceId
    ? matchTeamProjectSources(lastSnapshot, repos)
    : new Set()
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
  const team = snapshots.find(
    ({ binding }) => binding.groupId === selected && binding.spaceId === currentBinding?.spaceId
  )
  useEffect(() => {
    lastSnapshot = team
  }, [team])
  const sources = useMemo(() => {
    if (selected === 'all') {
      return null
    }
    return team ? matchTeamProjectSources(team, repos) : new Set<string>()
  }, [repos, selected, team])
  return { sources }
}
