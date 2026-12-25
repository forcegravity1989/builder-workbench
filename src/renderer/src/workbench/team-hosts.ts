import { useMemo, useSyncExternalStore } from 'react'
import { publishTeamHostMembers } from './team-host-labels'
import { useAppStore } from '@/store'
import { refreshRuntimeEnvironmentCatalogWithResult } from '@/runtime/rpc/environment-revisions/runtime-environment-pairing-refresh'
import type { PreloadedTeamDirectory } from '../../../preload/api/team-collaboration-api'
import type { TeamHostSyncResult } from '../../../shared/team-directory'
import {
  backfillStoredTeamBindingName,
  formatTeamDisplayName,
  isPlaceholderTeamName,
  normalizeTeamName,
  readStoredPrimaryTeamBinding,
  readStoredTeamBindings,
  TEAM_BINDINGS_STORAGE_KEY,
  TEAM_GROUP_STORAGE_KEY,
  TEAM_NAME_STORAGE_KEY,
  TEAM_SPACE_STORAGE_KEY,
  type StoredTeamBinding
} from '../../../shared/team-name'

export { formatTeamDisplayName }

let directoryRevision = 0
const teamDirectoryListeners = new Set<() => void>()

export function notifyTeamDirectoryChanged(): void {
  directoryRevision += 1
  teamDirectoryListeners.forEach((listener) => listener())
}

function subscribeTeamDirectory(listener: () => void): () => void {
  teamDirectoryListeners.add(listener)
  return () => teamDirectoryListeners.delete(listener)
}

export function teamDirectoryRevision(): number {
  return directoryRevision
}

export function useTeamDirectoryRevision(): number {
  return useSyncExternalStore(subscribeTeamDirectory, teamDirectoryRevision)
}

export type TeamBinding = StoredTeamBinding

export function rememberedTeamBinding(): TeamBinding {
  try {
    return readStoredPrimaryTeamBinding(window.localStorage)
  } catch {
    return { groupId: '', spaceId: '', name: '' }
  }
}

export function rememberedTeamBindings(): TeamBinding[] {
  try {
    return readStoredTeamBindings(window.localStorage)
  } catch {
    return []
  }
}

export function isTeamBound(groupId: string, spaceId: string, replacingGroupId?: string): boolean {
  return rememberedTeamBindings().some(
    (team) =>
      team.groupId !== replacingGroupId && (team.groupId === groupId || team.spaceId === spaceId)
  )
}

export function useTeamBindings(): TeamBinding[] {
  const revision = useTeamDirectoryRevision()
  // Binding storage is mutable outside React. Its revision invalidates this read.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => rememberedTeamBindings(), [revision])
}

export function rememberAdditionalTeamBinding(binding: TeamBinding, previous?: TeamBinding): void {
  const normalized: TeamBinding = {
    groupId: binding.groupId,
    spaceId: binding.spaceId,
    name: normalizeTeamName(binding.name, binding.groupId)
  }
  const primary = rememberedTeamBinding()
  const bindings = rememberedTeamBindings().filter((team) => team.groupId !== primary.groupId)
  const index = bindings.findIndex((team) => team.groupId === (previous ?? normalized).groupId)
  if (index === -1) {
    bindings.push(normalized)
  } else {
    bindings[index] = normalized
  }
  window.localStorage.setItem(TEAM_BINDINGS_STORAGE_KEY, JSON.stringify(bindings))
  notifyTeamDirectoryChanged()
}

export function rememberTeamBinding(groupId: string, spaceId: string, name?: string): void {
  try {
    const previous = rememberedTeamBinding()
    const rawName =
      name ?? (previous.groupId === groupId && previous.spaceId === spaceId ? previous.name : '')
    const nextName = normalizeTeamName(rawName, groupId)
    window.localStorage.setItem(TEAM_GROUP_STORAGE_KEY, groupId)
    window.localStorage.setItem(TEAM_SPACE_STORAGE_KEY, spaceId)
    window.localStorage.setItem(TEAM_NAME_STORAGE_KEY, nextName)
    notifyTeamDirectoryChanged()
  } catch {
    // The directory remains authoritative when browser storage is unavailable.
  }
}

export function rememberedTeamBindingName(groupId: string, spaceId: string): string {
  return (
    rememberedTeamBindings().find((team) => team.groupId === groupId && team.spaceId === spaceId)
      ?.name ?? ''
  )
}

export function rememberTeamBindingName(groupId: string, spaceId: string, name: string): boolean {
  try {
    if (!backfillStoredTeamBindingName(window.localStorage, groupId, spaceId, name)) {
      return false
    }
    notifyTeamDirectoryChanged()
    return true
  } catch {
    return false
  }
}

export function hasTeamBinding(): boolean {
  const binding = rememberedTeamBinding()
  return Boolean(binding.groupId && binding.spaceId)
}

let activeHostSyncCount = 0
let completedHostSyncInSession = false

export function shouldRunStartupTeamHostSync(): boolean {
  return activeHostSyncCount === 0 && !completedHostSyncInSession
}

/** Saves the other members' published links as disconnected remote hosts; null without a binding. */
export async function syncTeamHosts(options?: {
  refresh?: boolean
  preloadedDirectories?: PreloadedTeamDirectory[]
  directoryAlreadyChanged?: boolean
}): Promise<TeamHostSyncResult | null> {
  const teams = rememberedTeamBindings()
  if (!teams.length) {
    return null
  }
  activeHostSyncCount += 1
  try {
    const [primary, ...additionalTeams] = teams
    const missingNameGroupIds = teams
      .filter((team) => isPlaceholderTeamName(team.name, team.groupId))
      .map((team) => team.groupId)
    const total = await window.api.teamCollaboration.syncHosts({
      groupId: primary.groupId,
      spaceId: primary.spaceId,
      additionalTeams: additionalTeams.map(({ groupId, spaceId }) => ({ groupId, spaceId })),
      ...(missingNameGroupIds.length ? { missingNameGroupIds } : {}),
      ...(options?.preloadedDirectories?.length
        ? { preloadedDirectories: options.preloadedDirectories }
        : {}),
      refresh: options?.refresh
    })
    const current = rememberedTeamBindings()
    if (
      total.cancelled ||
      current.length !== teams.length ||
      teams.some(
        ({ groupId, spaceId }, index) =>
          current[index]?.groupId !== groupId || current[index]?.spaceId !== spaceId
      )
    ) {
      return null
    }
    if (!total.failedTeams) {
      completedHostSyncInSession = true
      publishTeamHostMembers(total.hostMembers ?? [])
    } else if (total.hostMembers?.length) {
      publishTeamHostMembers(total.hostMembers, { preserveOthers: true })
    }
    if (total.resolvedNames) {
      for (const team of teams) {
        const resolvedName = total.resolvedNames[team.groupId]
        if (resolvedName) {
          rememberTeamBindingName(team.groupId, team.spaceId, resolvedName)
        }
      }
    }
    if (total.added + total.updated > 0) {
      // Publish the changed rows before waiting on any host's reachability.
      const catalog = await refreshRuntimeEnvironmentCatalogWithResult()
      if (!catalog) {
        if (options?.refresh) {
          throw new Error('团队目录已同步，但未能重新读取本机主机列表。请重新打开「远程主机」。')
        }
        await useAppStore.getState().hydrateRuntimeEnvironmentStatuses()
      } else {
        useAppStore.getState().probeUnprobedRuntimeEnvironments()
      }
      if (!options?.directoryAlreadyChanged) {
        notifyTeamDirectoryChanged()
      }
    }
    return total
  } finally {
    activeHostSyncCount -= 1
  }
}
