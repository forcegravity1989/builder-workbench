import { answersBotSend } from '../../../../orchestration/federation/peer-mail/bot-reply-link'
import {
  removeOffers,
  claimReplyFiles
} from '../../../../orchestration/federation/paired-server-asks/peer-file-transfer'
import { defineOrchestrationMethod } from '../access/orchestration-method-access'
import {
  PeerMailRelayPayload,
  PeerMailReturnParams
} from '../../../../../../shared/rpc-contract/orchestration/orchestration-peer-mail-params'
import {
  clientEnvironmentParts,
  isClientEnvironment
} from '../../../../orchestration/federation/client-asks/client-ask-environment'
import {
  collectFileReceipt,
  type FileReceipts
} from '../../../../orchestration/federation/peer-mail/peer-file-receipts'
import { storePeerReply } from '../../../../orchestration/federation/peer-mail/peer-reply-store'
import { workspaceTeammateOf } from '../../../../../bots/team-share/agent-workspace-tracker'
import { requireRuntimePairing } from './peer-mail-methods'

/** A paired computer hands back the replies and notices its agents owe asks from this Orca's agents,
 *  in the pull's item shape; it acknowledges on its side exactly what this answers as taken. */
export const ORCHESTRATION_PEER_MAIL_RETURN_METHOD = defineOrchestrationMethod({
  name: 'orchestration.peerMailReturn',
  access: { kind: 'localOnly', targets: {} },
  permission: 'workspace',
  share: 'not-shared',
  params: PeerMailReturnParams,
  handler: async (params, ctx) => {
    const peerFingerprint = requireRuntimePairing(ctx)
    const { runtime } = ctx
    const db = runtime.getOrchestrationDb()
    const through = new Map<string, number>()
    const gone = new Set<string>()
    const receipts: FileReceipts = new Map()
    let returned = false
    for (const item of params.items) {
      const conversation = db.getPeerMailConversation(item.conversationId)
      // Only this Orca's conversation with that computer, under the pairing it calls with now.
      if (
        conversation?.role !== 'home' ||
        !isClientEnvironment(conversation.environment_id) ||
        conversation.peer_fingerprint !== peerFingerprint
      ) {
        gone.add(item.conversationId)
        continue
      }
      const payload = PeerMailRelayPayload.safeParse(safeJson(item.payload))
      if (payload.success && !answersBotSend(runtime, db, conversation, payload.data, true)) {
        through.set(
          item.conversationId,
          Math.max(through.get(item.conversationId) ?? 0, item.sequence)
        )
        continue
      }
      if (payload.success) {
        if (payload.data.notice && ctx.pairedDeviceId) {
          removeOffers(runtime, ctx.pairedDeviceId, payload.data.notice.requestId)
        }
        const stripBotIdentity = workspaceTeammateOf(ctx) !== null
        let fileReceived: boolean | undefined
        if (payload.data.uploaded && !db.getPeerMailMessage(item.messageId)) {
          if (
            stripBotIdentity ||
            !payload.data.replyTo ||
            !db.db
              .prepare(
                "SELECT 1 FROM federation_relay_items WHERE dispatch_id=? AND direction='to_worker' AND message_id=? AND kind='client_ask'"
              )
              .get(item.conversationId, payload.data.replyTo)
          ) {
            // Consume the invalid item without delivering it or confirming its files.
            through.set(
              item.conversationId,
              Math.max(through.get(item.conversationId) ?? 0, item.sequence)
            )
            continue
          }
          try {
            payload.data.body += `\n${await claimReplyFiles(
              runtime,
              conversation.local_party,
              payload.data.uploaded,
              true
            )}`
            fileReceived = true
          } catch {
            fileReceived = false
            payload.data.body = '附件接收失败，请重新请求文件。'
            delete payload.data.botAnswer
          }
        }
        const stored = storePeerReply(runtime, db, conversation, item.messageId, payload.data, {
          verifiedHostId:
            !stripBotIdentity && conversation.environment_id
              ? clientEnvironmentParts(conversation.environment_id)?.installationId
              : undefined,
          stripBotIdentity,
          fileReceived
        })
        if (payload.data.uploaded) {
          collectFileReceipt(db, receipts, item)
        }
        if (stored) {
          returned = true
          runtime.notifyMessageArrived(stored.to_handle, stored.type)
        }
      } else {
        console.warn(
          `[orchestration] Dropped an unreadable reply ${item.messageId} from a paired computer`
        )
      }
      through.set(
        item.conversationId,
        Math.max(through.get(item.conversationId) ?? 0, item.sequence)
      )
    }
    if (returned) {
      runtime.notifyPeerMailReturned()
    }
    return {
      acknowledgments: [...through].map(([conversationId, throughSequence]) => ({
        conversationId,
        throughSequence,
        ...(receipts.has(conversationId) ? { fileReceipts: receipts.get(conversationId) } : {})
      })),
      gone: [...gone]
    }
  }
})

function safeJson(value: string): unknown {
  try {
    return JSON.parse(value)
  } catch {
    return null
  }
}
