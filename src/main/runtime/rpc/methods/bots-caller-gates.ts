// Which bot changes an agent's CLI may not make; the owner's Orca and phone make them all.
import { InvalidArgumentError, type RpcContext } from '../core'
import { isAgentRpcCaller } from '../callers/rpc-caller-identity'
import type { BotItemOwnerActor } from '../../../bots/bot-items-input'

/** Buttons in the owner's Orca; an agent's CLI never presses them. */
export function ownerOnly(context: RpcContext, refusal: string): void {
  if (isAgentRpcCaller(context.caller)) {
    throw new InvalidArgumentError(refusal)
  }
}

/** Only this computer's desktop picker may grant access to a local package. Recheck additions
 *  against the host catalog, keeping missing previous choices removable. */
export async function checkBotLocalSkills(
  context: RpcContext,
  ids: readonly string[],
  botId?: string
): Promise<void> {
  if (context.caller?.kind !== 'desktop') {
    throw new InvalidArgumentError('Only the desktop owner can choose local skills.')
  }
  const current = botId
    ? context.runtime.bots.list().find((bot) => bot.id === botId)?.localSkillIds
    : []
  const added = ids.filter((id) => !current?.includes(id))
  if (!added.length) {
    return
  }
  const { listLocalSkills, resolveCandidate } = await import('../../../workbench/local-skills')
  const catalog = await listLocalSkills()
  try {
    await Promise.all(added.map((id) => resolveCandidate(catalog, id)))
  } catch {
    throw new InvalidArgumentError('所选技能已失效或不可用，请重新选择。')
  }
}

export function botItemOwnerActor(context: RpcContext): BotItemOwnerActor {
  ownerOnly(context, 'Only your owner changes items this way, in Orca.')
  context.runtime.bots.assertEnabled()
  return context.pairedDeviceId
    ? { kind: 'owner', device: context.pairedDeviceId }
    : { kind: 'owner' }
}
