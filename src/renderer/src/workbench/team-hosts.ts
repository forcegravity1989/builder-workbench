import { useAppStore } from '@/store'
import type { TeamHostSyncResult } from '../../../shared/team-directory'
import { TeamCollaborationRequestError } from './team-collaboration-error-copy'

const TEAM_GROUP_STORAGE_KEY = 'bw:team-group-id'
const TEAM_SPACE_STORAGE_KEY = 'bw:team-space-id'

export function rememberedTeamBinding(): { groupId: string; spaceId: string } {
  try {
    return {
      groupId: window.localStorage.getItem(TEAM_GROUP_STORAGE_KEY) ?? '',
      spaceId: window.localStorage.getItem(TEAM_SPACE_STORAGE_KEY) ?? ''
    }
  } catch {
    return { groupId: '', spaceId: '' }
  }
}

export function rememberTeamBinding(groupId: string, spaceId: string): void {
  try {
    window.localStorage.setItem(TEAM_GROUP_STORAGE_KEY, groupId)
    window.localStorage.setItem(TEAM_SPACE_STORAGE_KEY, spaceId)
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
  if (!result.ok) {
    // Surface the structured failure (category + raw detail) to the caller's toast/log.
    throw new TeamCollaborationRequestError(result)
  }
  if (result.added + result.updated > 0) {
    await useAppStore.getState().hydrateRuntimeEnvironmentStatuses()
  }
  return { added: result.added, updated: result.updated, failed: result.failed }
}
