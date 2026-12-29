import { PeerMailRelayPayload } from '../../../../../shared/rpc-contract/orchestration/orchestration-peer-mail-params'
import type { OrchestrationDb } from '../../db/orchestration-db'
import type { MessageRow } from '../../db/orchestration-records'
import { safeJson } from '../paired-server-asks/paired-server-ask-import'

type Ack = {
  conversationId: string
  throughSequence: number
  fileReceipts?: { messageId: string; received: boolean }[]
}

// Run inside the ACK transaction, after authenticating the conversation. Only local queued
// replies select the sender and receipt. A sequence alone never confirms file delivery.
export function settleFileReplies(db: OrchestrationDb, ack: Ack): MessageRow[] {
  const notices: MessageRow[] = []
  for (const row of db.listPendingFederationRelay(ack.conversationId, 'to_home')) {
    if (
      row.sequence > ack.throughSequence ||
      row.kind !== 'peer_mail' ||
      !row.payload.includes('"fileOffer"')
    ) {
      continue
    }
    const reply = PeerMailRelayPayload.safeParse(safeJson(row.payload))
    if (!reply.success || !reply.data.fileOffer) {
      continue
    }
    const id = row.message_id
    const confirmed = ack.fileReceipts?.filter((r) => r.messageId === id)
    const received = confirmed?.length === 1 && confirmed[0]?.received === true
    const subject = received ? '对方已接收附件' : '附件未确认送达'
    const body = received
      ? '附件已保存到对方会话。'
      : '附件传输失败或对方未确认接收，请核对后重新发送。'
    // Keep request-id recovery in sync even if the sending process restarted before the ACK.
    const status = received ? 'received' : 'failed'
    db.db
      .prepare(`UPDATE mutation_receipts
      SET receipt = CASE WHEN ? = 'received'
        THEN json_remove(json_set(receipt, '$.fileDelivery', 'received'), '$.warnings')
        ELSE json_set(receipt, '$.fileDelivery', 'failed', '$.warnings[0].code', 'files_not_sent', '$.warnings[0].message', ?) END,
          updated_at = datetime('now')
      WHERE method = 'orchestration.reply' AND state = 'completed'
        AND instr(receipt, ?) > 0 AND json_extract(receipt, '$.message.id') = ?
        AND json_extract(receipt, '$.fileDelivery') = 'pending'`)
      .run(status, body, id, id)
    notices.push(
      db.insertMessage({
        from: 'Monica',
        to: reply.data.fromAddress,
        subject,
        body: `回复 ${id} · ${body}`,
        threadId: reply.data.threadId ?? undefined
      })
    )
  }
  return notices
}
