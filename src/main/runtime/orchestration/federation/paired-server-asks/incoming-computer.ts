import { isTeamBot } from '../../../../bots/team-bot-visibility'
import { chatForItem } from '../../../rpc/methods/orchestration/messaging/bot-chat-address'
import { botChatTakingMail } from '../../../rpc/methods/bots-chats'
import { declineHeldPairedServerAsk } from './paired-server-ask-import'
import { botHomeMailSession } from '../../../../bots/bot-mail-chat'
import { botOfAddress, parseBotAddress } from '../../../../../shared/bot-roster'
import type { OrcaRuntimeService } from '../../../orca-runtime'
import type { OrchestrationDb } from '../../db/orchestration-db'
import {
  admitPairedServerCard,
  getPairedServerAccess,
  getPairedServerAsk,
  holdPairedServerAsk,
  listPairedServerAccess,
  listPairedServerAsks
} from '../../db/federation/paired-server-asks-store'
import { notifyPairedServerCardsChanged } from './paired-server-card-notices'
import { remindOwner } from './remind-owner'
import { OrchestrationError } from '../../orchestration-error'
import type { PeerMailDeliverParams } from '../../../../../shared/rpc-contract/orchestration/orchestration-peer-mail-params'
import type { z } from 'zod'

const prefix = 'incoming:'
export const incomingId = (deviceId: string): string => prefix + deviceId
export function incomingDevice(id: string): string | null {
  return id.startsWith(prefix) ? id.slice(prefix.length) : null
}

export function computerPaired(runtime: OrcaRuntimeService, id: string): Promise<boolean> {
  const device = incomingDevice(id)
  return device === null
    ? runtime.isOrchestrationEnvironmentPaired(id)
    : Promise.resolve(!!runtime.readPairedDeviceName(device))
}

// An incoming desktop need not be a server this host dials. Keep the reply
// conversation's environment NULL so the original desktop pulls its answers.
export function holdIncomingTask(
  runtime: OrcaRuntimeService,
  deviceId: string,
  fingerprint: string,
  botId: string,
  mail: z.infer<typeof PeerMailDeliverParams>,
  full = false
): boolean {
  const db = runtime.getOrchestrationDb()
  const id = incomingId(deviceId)
  if (
    db.db
      .prepare('SELECT 1 FROM federation_relay_items WHERE dispatch_id=? AND message_id=?')
      .get(mail.conversationId, `${mail.messageId}_declined`)
  ) {
    throw new OrchestrationError('invalid_argument', '对方已拒绝。')
  }
  if (!full && !runtime.bots.list().some((bot) => bot.id === botId && isTeamBot(bot))) {
    throw new OrchestrationError('invalid_argument', '请指定可接收任务的 Bot。')
  }
  const old = getPairedServerAsk(db, mail.messageId)
  if (old) {
    if (old.conversation_id !== mail.conversationId || old.environment_id !== id) {
      throw new OrchestrationError('request_mismatch', 'This request belongs to another computer.')
    }
    const saved = JSON.parse(old.payload)
    if (saved.localFull === true && !full) {
      declineHeldPairedServerAsk(runtime, old)
      throw new OrchestrationError('invalid_argument', '访问权限已变更，请重新发起请求。')
    }
    if (
      old.state === 'admit' &&
      mail.attachments?.length &&
      old.bot_id === botId &&
      saved.preparing
    ) {
      if (
        saved.subject !== mail.subject ||
        saved.body !== mail.body ||
        saved.to !== mail.to ||
        saved.item !== mail.item ||
        saved.chat !== mail.chat ||
        saved.type !== mail.type
      ) {
        throw new OrchestrationError('request_mismatch', '文件请求已变更。')
      }
      return false
    }
    return true
  }
  const allowed = full || getPairedServerAccess(db, id)?.state === 'allowed'
  if (allowed && !mail.preparing) {
    return false
  }
  if (!runtime.readPairedDeviceName(deviceId)) {
    throw new OrchestrationError('request_mismatch', 'Computer no longer paired.')
  }
  db.db
    .prepare(
      "INSERT OR IGNORE INTO peer_mail_conversations (conversation_id,role,peer_fingerprint) VALUES (?, 'peer', ?)"
    )
    .run(mail.conversationId, fingerprint)
  holdPairedServerAsk(db, {
    message_id: mail.messageId,
    conversation_id: mail.conversationId,
    server_key: id,
    environment_id: id,
    root_session: 'incoming',
    bot_id: botId,
    payload: JSON.stringify({ ...mail, rootSession: 'incoming', localFull: full }),
    state: 'card'
  })
  if (mail.preparing) {
    setTimeout(() => expirePreparation(runtime, mail.messageId), 15 * 60_000).unref()
  }
  if (allowed) {
    admitPairedServerCard(db, mail.messageId)
    return false
  }
  notifyPairedServerCardsChanged(runtime, [botId])
  remindOwner(runtime, botId, mail.messageId, 'task')
  return true
}

function expirePreparation(runtime: OrcaRuntimeService, messageId: string): void {
  try {
    const row = getPairedServerAsk(runtime.getOrchestrationDb(), messageId)
    if (row && incomingDevice(row.environment_id) && JSON.parse(row.payload).preparing) {
      declineHeldPairedServerAsk(runtime, row)
      notifyPairedServerCardsChanged(runtime)
    }
  } catch {
    console.warn('[peer mail] Cannot settle expired attachment request', messageId)
  }
}

export function removeExpiredPreparations(runtime: OrcaRuntimeService): void {
  const db = runtime.getOrchestrationDb()
  const expired = db.db
    .prepare(
      "SELECT message_id FROM paired_server_asks WHERE environment_id LIKE 'incoming:%' AND created_at<=datetime('now','-15 minutes')"
    )
    .all()
  for (const row of expired) {
    expirePreparation(runtime, String(row.message_id))
  }
}

export function incomingComputers(db: OrchestrationDb): string[] {
  const routes = [
    ...listPairedServerAccess(db).map((row) => row.environmentId),
    ...listPairedServerAsks(db, { state: 'card' }).map((row) => row.environment_id)
  ]
  return [...new Set(routes.filter((id) => incomingDevice(id) !== null))]
}

export async function prepareIncomingFiles(
  runtime: OrcaRuntimeService,
  deviceId: string,
  fingerprint: string,
  mail: z.infer<typeof PeerMailDeliverParams>,
  full: () => boolean
): Promise<{ chatId: string | null }> {
  const db = runtime.getOrchestrationDb()
  db.assertPeerMailConversation(mail.conversationId, fingerprint)
  const name = parseBotAddress(mail.to)
  const bot = name ? botOfAddress(runtime.bots.list(), name) : null
  if (
    !bot ||
    (!full() && !isTeamBot(bot)) ||
    bot.paused ||
    !mail.type ||
    mail.attachments ||
    mail.chat
  ) {
    throw new OrchestrationError('invalid_argument', '请指定可接收附件的 Bot 或事项。')
  }
  const preparedWithFullAccess = full()
  holdIncomingTask(runtime, deviceId, fingerprint, bot.id, mail, preparedWithFullAccess)
  const row = getPairedServerAsk(db, mail.messageId)
  if (row?.state !== 'admit' || row.bot_id !== bot.id) {
    return { chatId: null }
  }
  const chat = await chatForItem(runtime, mail.to, mail)
  const target = chat ? await botChatTakingMail(runtime, bot, chat) : null
  const chatId = target?.sessionId ?? (await botHomeMailSession(runtime, bot))
  if (
    getPairedServerAsk(db, mail.messageId)?.state !== 'admit' ||
    (!full() &&
      (preparedWithFullAccess ||
        !runtime.bots.list().some((current) => current.id === bot.id && isTeamBot(current))))
  ) {
    throw new OrchestrationError('invalid_argument', '文件接收授权已失效。')
  }
  return { chatId }
}
