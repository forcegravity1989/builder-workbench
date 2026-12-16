import { callBotRpc } from '@/lib/bot-hosts'
import { callBotGroupRpc } from '@/lib/bot-group-rpc'
import type { Bot } from '../../../../shared/bot-types'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import type { BotGroupSavePlan } from '../../../../shared/bots/bot-group-cross-host'
import { remoteRoster } from './bot-group-members-dialog-roster'

export type SaveBotGroupMembersResult = {
  group: BotGroup
  openedAsNew: boolean
  previousDeleteFailed: boolean
}

/**
 * Executes a planned group save: same-host create/update, local cross-host create/update,
 * or promoting a remote-hosted group to a local cross-host coordinator.
 */
export async function saveBotGroupMembers({
  group,
  name,
  order,
  picked,
  allBots,
  plan
}: {
  group?: BotGroup
  name: string
  order: readonly string[]
  picked: readonly Bot[]
  allBots: readonly Bot[]
  plan: BotGroupSavePlan
}): Promise<SaveBotGroupMembersResult> {
  const local = picked.filter((bot) => bot.hostId === plan.targetHostId)
  const remoteBots = plan.includeRemoteBots ? remoteRoster(order, allBots, group) : undefined
  const roster = {
    name: name.trim(),
    botIds: local.map((bot) => bot.id),
    ...(plan.includeRemoteBots && remoteBots ? { remoteBots } : {})
  }

  if (plan.action === 'promote-to-local' && group) {
    const { group: saved } = await callBotGroupRpc<{ group: BotGroup }>(
      { hostId: plan.targetHostId },
      'bots.groups.create',
      roster
    )
    let previousDeleteFailed = false
    try {
      await callBotRpc(group, 'bots.groups.delete', { groupId: group.id })
    } catch (error) {
      previousDeleteFailed = true
      console.warn(
        '[bot-groups] promoted group created, but deleting previous remote group failed',
        error
      )
    }
    return { group: saved, openedAsNew: true, previousDeleteFailed }
  }

  const isUpdate = plan.action === 'update' && group !== undefined
  const { group: saved } = await callBotGroupRpc<{ group: BotGroup }>(
    { hostId: plan.targetHostId },
    isUpdate ? 'bots.groups.update' : 'bots.groups.create',
    isUpdate ? { groupId: group.id, revision: group.revision, ...roster } : roster
  )
  return { group: saved, openedAsNew: !isUpdate, previousDeleteFailed: false }
}
