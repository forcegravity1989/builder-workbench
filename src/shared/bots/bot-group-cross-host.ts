import type { Bot } from '../bot-types'
import { LOCAL_EXECUTION_HOST_ID, type ExecutionHostId } from '../execution-host/execution-host'
import type { BotGroup, BotGroupRemoteMember, BotGroupReplyMode } from './bot-group-schema'

export const BOT_GROUP_MAX_MEMBERS = 32

export type BotGroupSaveAction = 'create' | 'update' | 'promote-to-local'

export type BotGroupSavePlan = {
  action: BotGroupSaveAction
  targetHostId: ExecutionHostId
  includeRemoteBots: boolean
  deletePreviousGroup: boolean
}

/** Whether a room has at least one local or remote member. */
export function botGroupHasMembers(group: Pick<BotGroup, 'members' | 'remoteMembers'>): boolean {
  return group.members.length > 0 || (group.remoteMembers?.length ?? 0) > 0
}

/** Total local + remote members in a group roster. */
export function botGroupMemberCount(localCount: number, remoteCount: number): number {
  return localCount + remoteCount
}

/** Default reply mode for a newly created group: first local bot when present, else all bots. */
export function botGroupInitialReplyMode(localBots: readonly Pick<Bot, 'id'>[]): BotGroupReplyMode {
  return localBots[0] ? { kind: 'bot', botId: localBots[0].id } : { kind: 'all' }
}

/** Agent template for a group's hidden home folder when created with local and/or remote bots. */
export function botGroupHomeAgent(
  localBots: readonly Pick<Bot, 'agent'>[],
  remoteMembers: readonly Pick<BotGroupRemoteMember, 'agent'>[]
): Bot['agent'] {
  return localBots[0]?.agent ?? remoteMembers[0]?.agent ?? 'claude'
}

/**
 * Decides where a group create/update should be saved:
 * - Same-host new or existing groups stay on that host unchanged.
 * - New cross-host groups are coordinated on `local` (with 0 or more local bots).
 * - Editing a remote-hosted group to include bots on another host promotes it to `local`
 *   so this desktop (which holds pairings to each remote computer) can route peer mail.
 */
export function planBotGroupSaveTarget({
  group,
  pickedHostIds,
  canMix
}: {
  group?: Pick<BotGroup, 'hostId' | 'remoteMembers'>
  pickedHostIds: readonly ExecutionHostId[]
  canMix: boolean
}): BotGroupSavePlan {
  const uniqueHosts = new Set(pickedHostIds)
  if (!group) {
    if (canMix && uniqueHosts.size > 1) {
      return {
        action: 'create',
        targetHostId: LOCAL_EXECUTION_HOST_ID,
        includeRemoteBots: true,
        deletePreviousGroup: false
      }
    }
    return {
      action: 'create',
      targetHostId: pickedHostIds[0] ?? LOCAL_EXECUTION_HOST_ID,
      includeRemoteBots: false,
      deletePreviousGroup: false
    }
  }

  if (group.hostId === LOCAL_EXECUTION_HOST_ID) {
    const spans =
      uniqueHosts.size > 1 ||
      (group.remoteMembers?.length ?? 0) > 0 ||
      (uniqueHosts.size === 1 && !uniqueHosts.has(LOCAL_EXECUTION_HOST_ID))
    return {
      action: 'update',
      targetHostId: LOCAL_EXECUTION_HOST_ID,
      includeRemoteBots: canMix && spans,
      deletePreviousGroup: false
    }
  }

  const staysOnSameRemoteHost = !canMix || (uniqueHosts.size === 1 && uniqueHosts.has(group.hostId))
  if (staysOnSameRemoteHost) {
    return {
      action: 'update',
      targetHostId: group.hostId,
      includeRemoteBots: false,
      deletePreviousGroup: false
    }
  }

  const hasRemoteMembers = [...uniqueHosts].some((hostId) => hostId !== LOCAL_EXECUTION_HOST_ID)
  return {
    action: 'promote-to-local',
    targetHostId: LOCAL_EXECUTION_HOST_ID,
    includeRemoteBots: hasRemoteMembers,
    deletePreviousGroup: true
  }
}
