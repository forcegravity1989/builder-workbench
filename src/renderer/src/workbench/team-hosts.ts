import { useMemo, useSyncExternalStore } from 'react'
import { useAppStore } from '@/store'
import type { TeamHostSyncResult } from '../../../shared/team-directory'

const TEAM_GROUP_STORAGE_KEY = 'bw:team-group-id'
const TEAM_SPACE_STORAGE_KEY = 'bw:team-space-id'
const TEAM_NAME_STORAGE_KEY = 'bw:team-name'
const TEAM_BINDINGS_STORAGE_KEY = 'bw:team-bindings'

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

export type TeamBinding = { groupId: string; spaceId: string; name: string }

export function rememberedTeamBinding(): TeamBinding {
  try {
    return {
      groupId: window.localStorage.getItem(TEAM_GROUP_STORAGE_KEY) ?? '',
      spaceId: window.localStorage.getItem(TEAM_SPACE_STORAGE_KEY) ?? '',
      name: window.localStorage.getItem(TEAM_NAME_STORAGE_KEY) ?? ''
    }
  } catch {
    return { groupId: '', spaceId: '', name: '' }
  }
}

export function rememberedTeamBindings(): TeamBinding[] {
  const primary = rememberedTeamBinding()
  const bindings = primary.groupId && primary.spaceId ? [primary] : []
  try {
    const saved: unknown = JSON.parse(
      window.localStorage.getItem(TEAM_BINDINGS_STORAGE_KEY) ?? '[]'
    )
    if (Array.isArray(saved)) {
      for (const binding of saved) {
        if (
          binding &&
          typeof binding.groupId === 'string' &&
          /^\d{1,32}$/.test(binding.groupId) &&
          typeof binding.spaceId === 'string' &&
          /^\d{1,32}$/.test(binding.spaceId) &&
          typeof binding.name === 'string' &&
          !bindings.some(
            ({ groupId, spaceId }) => groupId === binding.groupId || spaceId === binding.spaceId
          )
        ) {
          bindings.push(binding)
        }
      }
    }
  } catch {
    // A damaged list must not hide the legacy binding.
  }
  return bindings
}

export function useTeamBindings(): TeamBinding[] {
  const revision = useTeamDirectoryRevision()
  // Binding storage is mutable outside React. Its revision invalidates this read.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => rememberedTeamBindings(), [revision])
}

export function rememberAdditionalTeamBinding(binding: TeamBinding, previous?: TeamBinding): void {
  const primary = rememberedTeamBinding()
  const bindings = rememberedTeamBindings().filter((team) => team.groupId !== primary.groupId)
  const index = bindings.findIndex((team) => team.groupId === (previous ?? binding).groupId)
  if (index === -1) {
    bindings.push(binding)
  } else {
    bindings[index] = binding
  }
  window.localStorage.setItem(TEAM_BINDINGS_STORAGE_KEY, JSON.stringify(bindings))
  notifyTeamDirectoryChanged()
}

export function rememberTeamBinding(groupId: string, spaceId: string, name?: string): void {
  try {
    const previous = rememberedTeamBinding()
    const nextName =
      name ?? (previous.groupId === groupId && previous.spaceId === spaceId ? previous.name : '')
    window.localStorage.setItem(TEAM_GROUP_STORAGE_KEY, groupId)
    window.localStorage.setItem(TEAM_SPACE_STORAGE_KEY, spaceId)
    window.localStorage.setItem(TEAM_NAME_STORAGE_KEY, nextName)
    notifyTeamDirectoryChanged()
  } catch {
    // The directory remains authoritative when browser storage is unavailable.
  }
}

export function hasTeamBinding(): boolean {
  const binding = rememberedTeamBinding()
  return Boolean(binding.groupId && binding.spaceId)
}

/** Saves the other members' published links as disconnected remote hosts; null without a binding. */
export async function syncTeamHosts(options?: {
  refresh?: boolean
}): Promise<TeamHostSyncResult | null> {
  const teams = rememberedTeamBindings()
  if (!teams.length) {
    return null
  }
  const [primary, ...additionalTeams] = teams
  const total = await window.api.teamCollaboration.syncHosts({
    groupId: primary.groupId,
    spaceId: primary.spaceId,
    additionalTeams: additionalTeams.map(({ groupId, spaceId }) => ({ groupId, spaceId })),
    refresh: options?.refresh
  })
  if (total.added + total.updated > 0) {
    await useAppStore.getState().hydrateRuntimeEnvironmentStatuses()
    notifyTeamDirectoryChanged()
  }
  return total
}
