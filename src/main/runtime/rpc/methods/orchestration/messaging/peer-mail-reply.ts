import {
  fileSendFailed,
  checkOutgoing,
  pendingFiles,
  type FileApproval
} from '../../../../orchestration/federation/paired-server-asks/outgoing-files'
import { incomingId } from '../../../../orchestration/federation/paired-server-asks/incoming-computer'
import { offerFiles } from '../../../../orchestration/federation/paired-server-asks/peer-file-transfer'
import { uploadPeerMailFiles } from './peer-mail-files'
import { z } from 'zod'
import type { OrcaRuntimeService } from '../../../../orca-runtime'
import type { OrchestrationEntryCaller } from '../../../../orchestration/addressing/orchestration-caller-identity'
import type { PeerMailMessageRow } from '../../../../orchestration/db/federation/peer-mail-store'
import type { MessageRow } from '../../../../orchestration/db/orchestration-records'
import { OrchestrationError } from '../../../../orchestration/orchestration-error'
import {
  deliverPeerMail,
  peerMailMessageId,
  peerMailPairing,
  peerMailSender,
  peerMailSenderLabel,
  queuePeerMailReply,
  requirePeerMailServer
} from '../../../../orchestration/federation/peer-mail/peer-mail-delivery'
import { notifyPeerMailQueued } from '../../../../orchestration/federation/peer-mail/peer-mail-waiters'
import { recordReceiptBeforeNudge } from './mutation-replay-nudge'
import { botAnswerOf } from './bot-request-outcome'
import { runLifecycleWriteTransaction } from '../../../../orchestration/db/lifecycle-write-transaction-runner'
import {
  clientEnvironmentId,
  clientEnvironmentParts
} from '../../../../orchestration/federation/client-asks/client-ask-environment'
import {
  replyClient,
  listenerForClientEnvironment
} from '../../../../orchestration/federation/client-asks/client-ask-listeners'
import { queueClientItem } from '../../../../orchestration/federation/client-asks/client-ask-queue'
import type { ClientReplyPayload } from '../../../../../../shared/rpc-contract/orchestration/orchestration-peer-mail-params'
import { replySubject } from '../../../../../../shared/orchestration/mailbox/reply-subject'

const NOTHING_SENT = { effectsApplied: false } as const

/** A reply to mail that came from another Orca goes back over that mail's conversation. */
export async function replyOverPeerMail(args: {
  runtime: OrcaRuntimeService
  original: MessageRow
  route: PeerMailMessageRow
  id?: string
  approved?: FileApproval
  params: { files?: string[]; body: string; from?: string; on?: string }
  orchestrationCaller: OrchestrationEntryCaller | undefined
  orchestrationMutation: { callerFingerprint: string; requestId: string } | undefined
  recordMutationReceipt: ((receipt: unknown) => void) | undefined
}): Promise<unknown> {
  const { runtime, original, route, params } = args
  const db = runtime.getOrchestrationDb()
  const conversation = db.getPeerMailConversation(route.conversation_id)
  if (!conversation) {
    throw new OrchestrationError(
      'request_mismatch',
      `The conversation ${original.id} came on is gone from this Orca. No reply was sent.`,
      NOTHING_SENT
    )
  }
  const replier = args.orchestrationCaller?.address ?? params.from ?? original.to_handle
  const id = args.id ?? peerMailMessageId(args.orchestrationMutation)
  const subject = replySubject(original.subject)
  const threadId = original.thread_id ?? original.id
  const senderLabel = peerMailSenderLabel(runtime, replier)

  if (params.on !== undefined) {
    throw new OrchestrationError(
      'request_mismatch',
      `${original.id} came from ${original.from_handle}; its reply goes back there by itself. Drop --on. No reply was sent.`,
      NOTHING_SENT
    )
  }

  if (params.files?.length && conversation.role !== 'peer') {
    throw new OrchestrationError('invalid_argument', '请在原始 Bot 请求上回传文件。')
  }
  if (conversation.role === 'peer') {
    const files = params.files
    const transfer: { fileOffer?: Awaited<ReturnType<typeof offerFiles>>; uploaded?: string[] } = {}
    if (files?.length) {
      const env = conversation.environment_id
      const server = env ? await requirePeerMailServer(runtime, env) : null
      const client = server ? null : replyClient(runtime, conversation.peer_fingerprint)
      if (
        server &&
        (!server.takesFiles ||
          peerMailPairing(server) !== conversation.peer_fingerprint ||
          server.sharedHost)
      ) {
        throw new OrchestrationError('invalid_argument', '对端无法接收文件。')
      }
      const key = server?.peerFingerprint ?? incomingId(client!.deviceId)
      const approved = await checkOutgoing({
        runtime,
        serverKey: key,
        environmentId: env ?? key,
        pairing: conversation.peer_fingerprint,
        paths: files,
        caller: replier,
        target: original.from_handle,
        computer:
          server?.name ??
          (client ? (runtime.readPairedDeviceName(client.deviceId) ?? undefined) : undefined),
        full: client?.full,
        approved: args.approved,
        refused: () => fileSendFailed(id, original.from_handle, args.recordMutationReceipt),
        resume: (approved) => replyOverPeerMail({ ...args, id, approved })
      })
      if (!approved) {
        return pendingFiles(id, original.from_handle, args.recordMutationReceipt)
      }
      if (client) {
        transfer.fileOffer = await offerFiles(runtime, client, files, id, approved)
      } else if (server) {
        const result = await runtime.callOrchestrationWorkerServer(
          server.environmentId,
          'orchestration.peerMailPull',
          { replyDestination: conversation.conversation_id },
          15000,
          undefined,
          { expectedEnvironmentPairingRevision: server.pairingRevision }
        )
        const { chatId } = z.object({ chatId: z.string().min(1) }).parse(result)
        transfer.uploaded = await uploadPeerMailFiles(runtime, server, { files }, approved, chatId)
      }
    }
    const sender = peerMailSender(runtime, replier)
    // The answer's record and its queued reply commit together.
    runLifecycleWriteTransaction(db.db, 'peer_reply_with_answer', () => {
      queuePeerMailReply(db, conversation.conversation_id, id, {
        senderLabel,
        ...transfer,
        fromAddress: replier,
        subject,
        body: params.body,
        threadId,
        replyTo: original.id,
        sender,
        // Refuses a group room's second answer, before the original is marked read.
        ...botAnswerOf(db, original)
      })
      db.markAsRead([original.id], { kind: 'reply' })
    })
    return recordReceiptBeforeNudge(
      args.recordMutationReceipt,
      {
        message: { id, subject },
        to: original.from_handle,
        ...(transfer.fileOffer || transfer.uploaded
          ? {
              fileDelivery: 'pending',
              warnings: [
                {
                  code: 'recipient_delivery_held',
                  recipient: original.from_handle,
                  message: '附件待接收，请等待对方电脑确认后再报告送达。'
                }
              ]
            }
          : {})
      },
      () => notifyPeerMailQueued(db.db),
      { kind: 'messages', targets: [] }
    )
  }

  const environmentId = conversation.environment_id ?? ''
  if (!route.remote_party) {
    throw new OrchestrationError(
      'request_mismatch',
      `${original.id} does not say who sent it. No reply was sent.`,
      NOTHING_SENT
    )
  }
  const clientParts = clientEnvironmentParts(environmentId)
  if (clientParts !== null) {
    // Under the pairing the computer pulls with now; while it is offline, on this conversation,
    // which it pulls when it reconnects under the same pairing.
    const client = listenerForClientEnvironment(
      runtime,
      clientParts.deviceId,
      clientParts.installationId,
      conversation.peer_fingerprint
    )
    const current = client
      ? db.openHomePeerMailConversation({
          environmentId: clientEnvironmentId(client.deviceId, client.installationId),
          peerFingerprint: client.fingerprint,
          localParty: conversation.local_party ?? '',
          localPaneKey: conversation.local_pane_key
        })
      : conversation
    // A paired computer pulls it as it pulls asks, and gives it to its agent with no consent step.
    queueClientItem(db, {
      conversationId: current.conversation_id,
      messageId: id,
      kind: 'client_reply',
      payload: {
        senderLabel,
        to: route.remote_party,
        subject,
        body: params.body,
        threadId,
        replyTo: original.id,
        sender: peerMailSender(runtime, replier)
      } satisfies z.infer<typeof ClientReplyPayload>
    })
    db.markAsRead([original.id], { kind: 'reply' })
    return recordReceiptBeforeNudge(
      args.recordMutationReceipt,
      { message: { id, subject }, to: original.from_handle },
      () => notifyPeerMailQueued(db.db),
      { kind: 'messages', targets: [] }
    )
  }
  const server = await requirePeerMailServer(runtime, environmentId)
  // After a re-pair the server no longer knows the old conversation; continue it under the new pairing.
  const current = db.openHomePeerMailConversation({
    environmentId,
    peerFingerprint: peerMailPairing(server),
    localParty: conversation.local_party ?? '',
    localPaneKey: conversation.local_pane_key
  })
  const held = await deliverPeerMail(runtime, server, current, {
    id,
    to: route.remote_party,
    senderLabel,
    subject,
    body: params.body,
    threadId,
    replyTo: original.id,
    sender: peerMailSender(runtime, replier)
  })
  db.markAsRead([original.id], { kind: 'reply' })
  return recordReceiptBeforeNudge(
    args.recordMutationReceipt,
    {
      message: { id, subject },
      to: original.from_handle,
      server: server.name,
      ...(held.length > 0 ? { warnings: held } : {})
    },
    () => runtime.ensureOrchestrationPeerMailRelay(server.environmentId),
    { kind: 'federation', environmentId: server.environmentId }
  )
}
