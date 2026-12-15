import { useAppStore } from '@/store'
import type { TeamHostSyncResult } from '../../../shared/team-directory'

const TEAM_GROUP_STORAGE_KEY = 'bw:team-group-id'
const TEAM_SPACE_STORAGE_KEY = 'bw:team-space-id'
const TEAM_NAME_STORAGE_KEY = 'bw:team-name'

export function rememberedTeamBinding(): { groupId: string; spaceId: string; name: string } {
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

export function rememberTeamBinding(groupId: string, spaceId: string, name?: string): void {
  try {
    const previous = rememberedTeamBinding()
    const nextName =
      name ?? (previous.groupId === groupId && previous.spaceId === spaceId ? previous.name : '')
    window.localStorage.setItem(TEAM_GROUP_STORAGE_KEY, groupId)
    window.localStorage.setItem(TEAM_SPACE_STORAGE_KEY, spaceId)
    window.localStorage.setItem(TEAM_NAME_STORAGE_KEY, nextName)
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
  const { groupId, spaceId } = rememberedTeamBinding()
  if (!groupId || !spaceId) {
    return null
  }
  const result = await window.api.teamCollaboration.syncHosts({
    groupId,
    spaceId,
    ...(options?.refresh ? { refresh: true } : {})
  })
  if (result.added + result.updated > 0) {
    await useAppStore.getState().hydrateRuntimeEnvironmentStatuses()
  }
  return result
}
