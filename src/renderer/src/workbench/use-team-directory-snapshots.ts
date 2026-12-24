import { useEffect, useState } from 'react'
import {
  TEAM_DIRECTORY_MEMBER_NOT_MATCHED,
  type TeamDirectory
} from '../../../shared/team-directory'
import { isPlaceholderTeamName, normalizeTeamName } from '../../../shared/team-name'
import { teamDirectorySwrCache } from '../../../shared/team-settings-loading'
import { createSnapshotCache, useSnapshotCache } from './snapshot-cache'
import {
  rememberedTeamBindings,
  rememberTeamBindingName,
  teamDirectoryRevision,
  useTeamBindings,
  type TeamBinding
} from './team-hosts'

export type TeamDirectorySnapshot = {
  binding: TeamBinding
  directory?: Pick<TeamDirectory, 'projects' | 'hosts'>
  currentMemberId?: string | null
  environmentIdsByMember?: Record<string, string[]>
  failed: boolean
}

const NO_TEAMS: TeamDirectorySnapshot[] = []
const snapshots = createSnapshotCache<TeamDirectorySnapshot[] | undefined>(() => undefined)('teams')
let currentRead: { revision: number; background: boolean } | undefined
let lastRefresh = 0
let lastNameBackfillRevision = -1

async function readSnapshot(
  binding: TeamBinding,
  refresh: boolean,
  isCurrent: () => boolean
): Promise<TeamDirectorySnapshot> {
  const { groupId, spaceId } = binding
  try {
    const { directory, fileId, currentMemberId, environmentIdsByMember, groupName } =
      await window.api.teamCollaboration.readDirectory({
        groupId,
        spaceId,
        preview: true,
        refresh,
        resolveName: isPlaceholderTeamName(binding.name, groupId)
      })
    // Share preloaded directory with TeamSettingsDialog SWR cache so opening settings is 0ms.
    const storage = typeof window !== 'undefined' ? window.localStorage : null
    teamDirectorySwrCache.write(
      groupId,
      spaceId,
      { directory, fileId, currentMemberId },
      { storage }
    )
    const resolvedName = normalizeTeamName(groupName, groupId)
    return {
      binding: resolvedName ? { ...binding, name: resolvedName } : binding,
      directory: { projects: directory.projects, hosts: directory.hosts },
      currentMemberId,
      environmentIdsByMember,
      failed: false
    }
  } catch (error) {
    const revoked =
      error instanceof Error && error.message.includes(TEAM_DIRECTORY_MEMBER_NOT_MATCHED)
    if (revoked && isCurrent()) {
      // A slower group must not keep a revoked source available for a later retry.
      const previous = snapshots.read()
      if (previous?.some((team) => team.binding.groupId === groupId && team.directory)) {
        snapshots.publish(
          previous.map((team) =>
            team.binding.groupId === groupId ? { binding: team.binding, failed: true } : team
          )
        )
      }
    }
    const cached = revoked
      ? undefined
      : snapshots
          .read()
          ?.find((team) => team.binding.groupId === groupId && team.binding.spaceId === spaceId)
    return { ...cached, binding, failed: true }
  }
}

// Navigation can outlive a slow directory read. Only a newer refresh or a directory
// change supersedes it, and all teams are published together to avoid regrouping cards.
export function preloadTeamDirectories(refreshRevision?: number): void {
  const revision = teamDirectoryRevision()
  const refresh = refreshRevision !== undefined && refreshRevision > lastRefresh
  if (!refresh && revision === lastNameBackfillRevision) {
    return
  }
  if (currentRead?.revision === revision && !refresh) {
    if (refreshRevision !== undefined) {
      currentRead.background = false
    }
    return
  }
  const bindings = rememberedTeamBindings()
  if (!bindings.length) {
    return
  }
  if (refresh) {
    lastRefresh = refreshRevision
  }
  const read = { revision, background: refreshRevision === undefined }
  currentRead = read
  const isCurrent = () => currentRead === read && revision === teamDirectoryRevision()
  // Read bound teams sequentially to prevent multi-team bursts into the WeLink gateway.
  const run = async (): Promise<void> => {
    const results: TeamDirectorySnapshot[] = []
    for (const binding of bindings) {
      if (!isCurrent()) {
        return
      }
      results.push(await readSnapshot(binding, refresh, isCurrent))
    }
    if (snapshots.pending === pending) {
      snapshots.pending = null
      const publish = isCurrent() && (!read.background || results.some((team) => team.directory))
      currentRead = undefined
      if (publish) {
        let backfilled = false
        for (let index = 0; index < results.length; index += 1) {
          const nextBinding = results[index].binding
          if (nextBinding.name && nextBinding.name !== bindings[index]?.name) {
            if (
              rememberTeamBindingName(nextBinding.groupId, nextBinding.spaceId, nextBinding.name)
            ) {
              backfilled = true
            }
          }
        }
        if (backfilled) {
          lastNameBackfillRevision = teamDirectoryRevision()
        }
        snapshots.publish(results)
      }
    }
  }
  const pending = run()
  snapshots.pending = pending
}

export function readCachedTeamDirectorySnapshots(): readonly TeamDirectorySnapshot[] {
  return snapshots.read() ?? NO_TEAMS
}

export function useTeamDirectorySnapshots(
  settingsOpen: boolean,
  refreshRevision = 0
): TeamDirectorySnapshot[] | undefined {
  const bindings = useTeamBindings()
  // Retry an entirely failed previous visit before falling back to ungrouped cards.
  const [previousFailure] = useState(() => {
    const previous = snapshots.read()
    return previous?.some((team) => team.directory) ? undefined : previous
  })
  const cached = useSnapshotCache(snapshots)
  useEffect(() => {
    if (!settingsOpen && bindings.length) {
      preloadTeamDirectories(refreshRevision)
    }
  }, [settingsOpen, refreshRevision, bindings])
  if (!bindings.length) {
    return NO_TEAMS
  }
  return cached !== previousFailure &&
    cached?.length === bindings.length &&
    cached.every(
      ({ binding }, index) =>
        binding.groupId === bindings[index].groupId &&
        binding.spaceId === bindings[index].spaceId &&
        binding.name === bindings[index].name
    )
    ? cached
    : undefined
}
