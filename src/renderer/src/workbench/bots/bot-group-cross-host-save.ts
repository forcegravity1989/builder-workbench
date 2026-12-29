import { translate } from '@/i18n/i18n'
import { stampBotHost } from '@/lib/bot-catalog-snapshot'
import { callBotGroupRpc } from '@/lib/bot-group-rpc'
import { botRefKey } from '@/lib/bot-hosts'
import type { Bot } from '../../../../shared/bot-types'
import type { BotGroup, BotGroupRemoteMember } from '../../../../shared/bots/bot-group'
import type {
  BotGroupSavePlan,
  CrossHostPerspective
} from '../../../../shared/bots/bot-group-cross-host'
import {
  LOCAL_EXECUTION_HOST_ID,
  parseRoutableExecutionHostId,
  toRuntimeExecutionHostId,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import {
  groupChatTarget,
  groupMemberKeys,
  mixable,
  remoteRoster,
  withUnlistedMembers
} from '@/components/bots/bot-group-members-dialog-roster'

export type BotCrossHostUnavailabilityReason =
  | 'owner-missing-viewer'
  | 'owner-missing-peer'
  | 'paired-only'
  | 'same-computer'
  | null

/** Determines why `bot` cannot be selected for `group`, or null when selectable. */
export function botCrossHostUnavailabilityReason({
  bot,
  group,
  canMix,
  pickHost,
  perspective
}: {
  bot: Pick<Bot, 'hostId'>
  group: Pick<BotGroup, 'hostId'> | undefined
  canMix: boolean
  pickHost: ExecutionHostId | null
  perspective: CrossHostPerspective | null
}): BotCrossHostUnavailabilityReason {
  if (!canMix) {
    return pickHost !== null && bot.hostId !== pickHost ? 'same-computer' : null
  }
  if (!group || group.hostId === LOCAL_EXECUTION_HOST_ID) {
    return mixable(bot.hostId) ? null : 'paired-only'
  }
  if (String(bot.hostId).startsWith('owner-remote:')) {
    return null
  }
  if (!perspective) {
    return bot.hostId === group.hostId ? null : 'same-computer'
  }
  const route = perspective.viewerHostToOwnerRoute(bot.hostId)
  if (route.kind === 'owner-local' || route.kind === 'owner-remote') {
    return null
  }
  if (route.kind === 'unpaired-with-owner') {
    return route.reason
  }
  return 'paired-only'
}

/** Synthetic hostId for an owner-host remote member whose computer is not paired with the viewer. */
function unlistedOwnerRemoteHostId(ownerEnvironmentId: string): ExecutionHostId {
  return `owner-remote:${ownerEnvironmentId}` as ExecutionHostId
}

/** Resolves a remote member stored on `group.hostId` to its hostId in the viewer's catalog. */
export function resolveRemoteMemberViewerHostId(
  member: Pick<BotGroupRemoteMember, 'environmentId'>,
  groupHostId: ExecutionHostId,
  perspective: CrossHostPerspective | null
): ExecutionHostId {
  if (groupHostId === LOCAL_EXECUTION_HOST_ID) {
    return toRuntimeExecutionHostId(member.environmentId)
  }
  return (
    perspective?.ownerEnvToViewerHost(member.environmentId) ??
    unlistedOwnerRemoteHostId(member.environmentId)
  )
}

/** Group member keys mapped into the viewer's host namespace so local & paired bots pre-check accurately. */
export function mappedGroupMemberKeys(
  group: BotGroup,
  perspective: CrossHostPerspective | null
): string[] {
  if (group.hostId === LOCAL_EXECUTION_HOST_ID) {
    return groupMemberKeys(group)
  }
  return [
    ...group.members.map((member) => botRefKey({ hostId: group.hostId, id: member.botId })),
    ...(group.remoteMembers ?? []).map((member) =>
      botRefKey({
        hostId: resolveRemoteMemberViewerHostId(member, group.hostId, perspective),
        id: member.botId
      })
    )
  ]
}

/** Catalog bots plus any remote member of `group` not currently listed in the viewer's catalog. */
export function withMappedUnlistedMembers(
  bots: readonly Bot[],
  group: BotGroup | undefined,
  perspective: CrossHostPerspective | null
): Bot[] {
  if (!group || group.hostId === LOCAL_EXECUTION_HOST_ID) {
    return withUnlistedMembers(bots, group)
  }
  const listed = new Set(bots.map(botRefKey))
  const unlisted = (group.remoteMembers ?? []).flatMap((member): Bot[] => {
    const hostId = resolveRemoteMemberViewerHostId(member, group.hostId, perspective)
    if (listed.has(botRefKey({ hostId, id: member.botId }))) {
      return []
    }
    return [
      stampBotHost(hostId, {
        id: member.botId,
        name: member.name,
        hostId: LOCAL_EXECUTION_HOST_ID,
        folder: member.botId,
        folderWorkspaceId: '',
        agent: member.agent,
        avatar: member.avatar,
        ...(member.avatarColor ? { avatarColor: member.avatarColor } : {}),
        ...(member.avatarOutfit ? { avatarOutfit: member.avatarOutfit } : {}),
        paused: false,
        notifications: { needsPermission: false, taskComplete: false, couldNotFinish: false },
        members: [],
        slack: null,
        linear: null,
        github: null,
        chatSessionId: member.chatSessionId,
        createdAt: 0,
        updatedAt: 0
      })
    ]
  })
  return unlisted.length === 0 ? [...bots] : [...bots, ...unlisted]
}

/** Translates viewer-side picked bots into owner-host `remoteBots` payloads with owner-side environmentIds. */
export function buildOwnerRemoteRoster({
  order,
  allBots,
  group,
  perspective
}: {
  order: readonly string[]
  allBots: readonly Bot[]
  group: BotGroup | undefined
  perspective: CrossHostPerspective | null
}) {
  if (!group || group.hostId === LOCAL_EXECUTION_HOST_ID) {
    return remoteRoster(order, allBots, group)
  }
  const remoteByViewerKey = new Map(
    (group.remoteMembers ?? []).map((member) => [
      botRefKey({
        hostId: resolveRemoteMemberViewerHostId(member, group.hostId, perspective),
        id: member.botId
      }),
      member
    ])
  )
  return order.flatMap((key) => {
    const kept = remoteByViewerKey.get(key)
    const bot = allBots.find((entry) => botRefKey(entry) === key)
    if (bot) {
      const route = perspective?.viewerHostToOwnerRoute(bot.hostId)
      if (route?.kind === 'owner-local') {
        return []
      }
      if (route?.kind === 'owner-remote') {
        const chatSessionId = groupChatTarget(bot) ?? kept?.chatSessionId
        if (!chatSessionId) {
          throw new Error(
            translate(
              'bots.groups.remoteNeedsChat',
              'Open a chat with {{name}} once, then add it to the group.',
              { name: bot.name }
            )
          )
        }
        return [
          {
            environmentId: route.ownerEnvironmentId,
            botId: bot.id,
            chatSessionId,
            name: bot.name,
            avatar: bot.avatar,
            ...(bot.avatarColor ? { avatarColor: bot.avatarColor } : {}),
            ...(bot.avatarOutfit ? { avatarOutfit: bot.avatarOutfit } : {}),
            agent: bot.agent
          }
        ]
      }
    }
    if (kept) {
      return [(({ computer: _computer, joinedAfter: _joinedAfter, ...rest }) => rest)(kept)]
    }
    const parsed = parseRoutableExecutionHostId(bot?.hostId)
    if (parsed?.kind === 'local' || parsed?.kind === 'runtime') {
      throw new Error(
        translate(
          'bots.groups.ownerHostUnpairedError',
          'The group host is not paired with the selected bot’s computer.'
        )
      )
    }
    return []
  })
}

export type SaveBotGroupMembersResult = {
  group: BotGroup
  openedAsNew: boolean
}

/**
 * Executes a planned group save:
 * - Existing groups ALWAYS update in-place on `group.hostId` (`bots.groups.update`), preserving
 *   `group.id`, message history, and threads.
 * - New groups create on `plan.targetHostId` (`bots.groups.create`).
 */
export async function saveBotGroupMembers({
  group,
  name,
  order,
  picked,
  allBots,
  plan,
  perspective
}: {
  group?: BotGroup
  name: string
  order: readonly string[]
  picked: readonly Bot[]
  allBots: readonly Bot[]
  plan: BotGroupSavePlan
  perspective: CrossHostPerspective | null
}): Promise<SaveBotGroupMembersResult> {
  const ownerLocalBots = picked.filter((bot) => bot.hostId === plan.targetHostId)
  const remoteBots = plan.includeRemoteBots
    ? buildOwnerRemoteRoster({ order, allBots, group, perspective })
    : undefined
  const roster = {
    name: name.trim(),
    botIds: ownerLocalBots.map((bot) => bot.id),
    ...(plan.includeRemoteBots && remoteBots ? { remoteBots } : {})
  }

  const isUpdate = plan.action === 'update' && group !== undefined
  const { group: saved } = await callBotGroupRpc<{ group: BotGroup }>(
    { hostId: plan.targetHostId },
    isUpdate ? 'bots.groups.update' : 'bots.groups.create',
    isUpdate ? { groupId: group.id, revision: group.revision, ...roster } : roster
  )
  return { group: saved, openedAsNew: !isUpdate }
}
