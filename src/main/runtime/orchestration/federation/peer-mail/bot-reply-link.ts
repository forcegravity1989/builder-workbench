import { parseOrcaSessionAddress } from '../../../../../shared/agent-session/identity/orca-session-address'
import { botOfSession } from '../../../../bots/bot-session-tabs'
import type { PeerMailConversationRow } from '../../db/federation/peer-mail-store'
import type { OrchestrationDb } from '../../db/orchestration-db'
import type { PeerMailRuntime } from './peer-mail-delivery'

/** Client asks already have durable outgoing relay items. Direct sends don't.
 * Reserve the id before sending since a fast reply can race the send receipt.
 * Only local sends have no sender label (the wire requires a non-empty one). */
export function rememberBotSend(
  db: OrchestrationDb,
  conversationId: string,
  messageId: string
): void {
  db.db
    .prepare(
      "INSERT OR IGNORE INTO peer_mail_messages (message_id, conversation_id, sender_label, remote_party) VALUES (?, ?, '', NULL)"
    )
    .run(messageId, conversationId)
}

/** A home conversation is reused by a pair of computers for many sends. A
 * conversation id alone must not let a peer start new work on the opener. */
export function answersBotSend(
  runtime: Pick<PeerMailRuntime, 'bots'>,
  db: OrchestrationDb,
  conversation: PeerMailConversationRow,
  reply: { replyTo?: string; botAnswer?: { requestId: string }; notice?: { requestId: string } },
  client: boolean
): boolean {
  const sid = parseOrcaSessionAddress(conversation.local_party ?? '')
  if (!sid || !botOfSession(runtime.bots, sid)) {
    return true
  }
  const id = reply.replyTo
  if (
    !id ||
    (reply.botAnswer && reply.botAnswer.requestId !== id) ||
    (reply.notice && reply.notice.requestId !== id)
  ) {
    return false
  }
  if (client) {
    return !!db.db
      .prepare(
        "SELECT 1 FROM federation_relay_items WHERE dispatch_id=? AND direction='to_worker' AND message_id=? AND kind IN ('client_ask','client_reply')"
      )
      .get(conversation.conversation_id, id)
  }
  const sent = db.getPeerMailMessage(id)
  return sent?.conversation_id === conversation.conversation_id && sent.sender_label === ''
}
