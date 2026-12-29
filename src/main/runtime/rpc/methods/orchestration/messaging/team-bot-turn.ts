import { botOfAddress, parseBotAddress } from '../../../../../../shared/bot-roster'
import { botOfSession } from '../../../../../bots/bot-session-tabs'
import { isTeamBot, teamReadOnly } from '../../../../../bots/team-bot-visibility'
import { botNotFound } from '../../../../../bots/bot-request-policy'
import type { RpcContext } from '../../../core'
import type { OrchestrationDb } from '../../../../orchestration/db/orchestration-db'
import { sessionCallerOf } from '../../../../orchestration/addressing/orchestration-caller-identity'
import { botRequestRecord } from './bot-request-record'
import { readBotTurn } from './bot-turn-read'
import { creatorSession, refuse, type ActingMail } from './bot-recipient'

/** Follow admitted request records, never a peer's claim to act for our owner.
 * A fresh owner turn has no such request IDs, even in the very same chat. */
export function delegatedTurn(db: OrchestrationDb, ids: readonly string[]): boolean {
  return ids.some((id) => {
    const record = botRequestRecord(db, id)
    return (
      record?.teamDelegated ??
      (record?.fromPairedComputer !== undefined ||
        record?.fromPairedServer !== undefined ||
        record?.fromComputer !== undefined ||
        !!db.getPeerMailMessage(id))
    )
  })
}

/** A worker may outlive its creator's turn. Its dispatch records the launch scope;
 * --for binds a specific question even when the coordinator has moved on. */
export function delegatedWorker(db: OrchestrationDb, id: string): boolean | undefined {
  const question = db.getDispatchContextById(id)?.for_message_id
  if (question && delegatedTurn(db, [question])) {
    return true
  }
  const options = db.getWorkerDispatch(id)?.start_options
  if (!options) {
    return undefined
  }
  try {
    const saved: unknown = JSON.parse(options)?.teamDelegated
    return typeof saved === 'boolean' ? saved : undefined
  } catch {
    return true
  }
}

export async function teamDirectoryOnly(
  ctx: RpcContext,
  localSession?: string,
  sender?: ActingMail['sender'],
  terminalHandle?: string
): Promise<boolean> {
  if (ctx.pairedDeviceId || teamReadOnly(ctx)) {
    return teamReadOnly(ctx)
  }
  if (ctx.caller?.kind === 'desktop' && !ctx.orchestrationCaller && !sender) {
    return false
  }
  const caller = sessionCallerOf(ctx.orchestrationCaller)
  const evidence = ctx.orchestrationCompatibilityEvidence
  const handle = evidence?.terminalHandle ?? terminalHandle
  const identity =
    caller ??
    sender ??
    (handle || evidence?.paneKey
      ? {
          address: handle ?? '',
          terminalHandle: handle ?? null,
          paneKey: evidence?.paneKey ?? null,
          orcaSessionId: null
        }
      : undefined)
  const session = caller?.sessionId ?? localSession
  if (!identity && !session) {
    return false
  }
  const { runtime } = ctx
  const db =
    runtime.getExistingOrchestrationDbForReceipts?.() ??
    (session && botOfSession(runtime.bots, session) ? runtime.getOrchestrationDb() : null)
  if (!db) {
    return false
  }
  const creator = identity && creatorSession(db, identity)
  if (creator?.dispatchId) {
    const saved = delegatedWorker(db, creator.dispatchId)
    if (saved !== undefined) {
      return saved
    }
  }
  const root = creator?.sessionId || session
  if (!root || !botOfSession(runtime.bots, root)) {
    return false
  }
  const { turn } = await readBotTurn(runtime, db, root)
  return delegatedTurn(db, turn.requestIds)
}

/** Before resolving a chat, item or file, use the same address precedence as Orca,
 * including an ID that would otherwise fall through to a different bot's name. */
export function requireTeamAddress(runtime: RpcContext['runtime'], to: string): void {
  const name = parseBotAddress(to)
  if (name === null) {
    return
  }
  const bots = runtime.bots.list()
  const target = botOfAddress(bots, name)
  if (!target || !isTeamBot(target)) {
    refuse(botNotFound(name, bots.filter(isTeamBot)))
  }
}
