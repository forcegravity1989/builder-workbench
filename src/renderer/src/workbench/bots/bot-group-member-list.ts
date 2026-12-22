import { botRefKey } from '@/lib/bot-hosts'
import type { Bot, BotAgent } from '../../../../shared/bot-types'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import {
  LOCAL_EXECUTION_HOST_ID,
  toRuntimeExecutionHostId,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'

export type BotGroupMemberStatus = 'working' | 'paused' | 'offline' | 'ready'

export type BotGroupMemberEntry = {
  key: string
  botId: string
  hostId: ExecutionHostId
  name: string
  agent: BotAgent
  avatar: Bot['avatar']
  avatarColor?: Bot['avatarColor']
  avatarOutfit?: Bot['avatarOutfit']
  /** Catalog Bot record when available on this client; null for offline unlisted remote members. */
  bot: Bot | null
  isRemote: boolean
  isDefaultResponder: boolean
  status: BotGroupMemberStatus
  purpose: string | null
  /** Remote host display label, or null when the bot runs on this computer. */
  hostLabel: string | null
}

export type ResolveBotGroupMemberEntriesInput = {
  group: BotGroup
  bots: readonly Bot[]
  liveHostIds: readonly ExecutionHostId[]
  workingSessionIds?: ReadonlySet<string>
  purposes?: ReadonlyMap<string, string>
  hostLabels?: ReadonlyMap<ExecutionHostId, string>
  /** Maps an owner-host remote environmentId to the viewer's ExecutionHostId (e.g. 'local' on Host B). */
  resolveRemoteHostId?: (ownerEnvironmentId: string) => ExecutionHostId | null
}

/** Prefer the higher-revision group snapshot so member edits reflect immediately before transcript re-read finishes. */
export function pickFreshBotGroup(
  listed: BotGroup | undefined,
  transcript: BotGroup | undefined
): BotGroup | undefined {
  if (!listed) {
    return transcript
  }
  if (!transcript) {
    return listed
  }
  return listed.revision >= transcript.revision ? listed : transcript
}

/** Resolve every Bot belonging to `group` (local + remote, including offline remote members) without mixing in non-members. */
export function resolveBotGroupMemberEntries({
  group,
  bots,
  liveHostIds,
  workingSessionIds,
  purposes,
  hostLabels,
  resolveRemoteHostId
}: ResolveBotGroupMemberEntriesInput): BotGroupMemberEntry[] {
  const byKey = new Map(bots.map((bot) => [botRefKey(bot), bot]))
  const liveSet = new Set(liveHostIds)
  const seen = new Set<string>()
  const entries: BotGroupMemberEntry[] = []

  const defaultBotId = group.replyMode.kind === 'bot' ? group.replyMode.botId : null
  const groupHostOffline = group.hostId !== LOCAL_EXECUTION_HOST_ID && !liveSet.has(group.hostId)

  for (const member of group.members) {
    const key = botRefKey({ hostId: group.hostId, id: member.botId })
    if (seen.has(key)) {
      continue
    }
    seen.add(key)
    const bot = byKey.get(key) ?? null
    if (!bot) {
      continue
    }
    const isWorking = workingSessionIds?.has(member.sessionId) === true
    const status: BotGroupMemberStatus = isWorking
      ? 'working'
      : groupHostOffline
        ? 'offline'
        : bot.paused
          ? 'paused'
          : 'ready'

    entries.push({
      key,
      botId: bot.id,
      hostId: bot.hostId,
      name: bot.name,
      agent: bot.agent,
      avatar: bot.avatar,
      avatarColor: bot.avatarColor,
      avatarOutfit: bot.avatarOutfit,
      bot,
      isRemote: bot.hostId !== LOCAL_EXECUTION_HOST_ID,
      isDefaultResponder: defaultBotId === bot.id,
      status,
      purpose: purposes?.get(key) ?? null,
      hostLabel:
        bot.hostId === LOCAL_EXECUTION_HOST_ID ? null : (hostLabels?.get(bot.hostId) ?? null)
    })
  }

  for (const remote of group.remoteMembers ?? []) {
    const mappedHostId = resolveRemoteHostId?.(remote.environmentId) ?? null
    const hostId = mappedHostId ?? toRuntimeExecutionHostId(remote.environmentId)
    const key = botRefKey({ hostId, id: remote.botId })
    if (seen.has(key)) {
      continue
    }
    seen.add(key)
    const bot = byKey.get(key) ?? null
    const isLocalOnViewer = hostId === LOCAL_EXECUTION_HOST_ID
    const hostOnline = isLocalOnViewer || liveSet.has(hostId)
    const status: BotGroupMemberStatus =
      !hostOnline || !bot ? 'offline' : bot.paused ? 'paused' : 'ready'

    entries.push({
      key,
      botId: remote.botId,
      hostId,
      name: bot?.name ?? remote.name,
      agent: bot?.agent ?? remote.agent,
      avatar: bot ? bot.avatar : remote.avatar,
      avatarColor: bot ? bot.avatarColor : remote.avatarColor,
      avatarOutfit: bot ? bot.avatarOutfit : remote.avatarOutfit,
      bot,
      isRemote: !isLocalOnViewer,
      isDefaultResponder: false,
      status,
      purpose: purposes?.get(key) ?? null,
      hostLabel: isLocalOnViewer ? null : (hostLabels?.get(hostId) ?? remote.computer ?? null)
    })
  }

  return entries
}
