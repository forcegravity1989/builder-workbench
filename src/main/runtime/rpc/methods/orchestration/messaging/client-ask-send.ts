import {
  fileSendFailed,
  checkOutgoing,
  pendingFiles,
  type FileApproval
} from '../../../../orchestration/federation/paired-server-asks/outgoing-files'
import { incomingId } from '../../../../orchestration/federation/paired-server-asks/incoming-computer'
import { offerFiles } from '../../../../orchestration/federation/paired-server-asks/peer-file-transfer'
import type { z } from 'zod'
import { parseBotAddress } from '../../../../../../shared/bot-roster'
import {
  BOT_REQUEST_UNREAD_NOTE_PAIRED,
  sentRequestAwaitsWord
} from '../../../../../bots/bot-request-pending-view'
import type { OrcaRuntimeService } from '../../../../orca-runtime'
import { prepareGroupPeerMailBinding } from '../../../../../bots/bot-group-peer-mail-binding'
import {
  sessionCallerOf,
  type OrchestrationEntryCaller
} from '../../../../orchestration/addressing/orchestration-caller-identity'
import type { OrchestrationCompatibilityCallerAuthority } from '../../../../orchestration/terminal-authority/orchestration-compatibility-authority'
import { OrchestrationError } from '../../../../orchestration/orchestration-error'
import {
  peerMailMessageId,
  peerMailSender,
  peerMailSenderLabel
} from '../../../../orchestration/federation/peer-mail/peer-mail-delivery'
import { notifyPeerMailQueued } from '../../../../orchestration/federation/peer-mail/peer-mail-waiters'
import {
  forgetPeerQuestionOut,
  recordPeerQuestionOut
} from '../../../../orchestration/federation/peer-mail/peer-questions-out'
import { clientEnvironmentId } from '../../../../orchestration/federation/client-asks/client-ask-environment'
import {
  lastClientAskName,
  requireListeningClient
} from '../../../../orchestration/federation/client-asks/client-ask-listeners'
import { queueClientItem } from '../../../../orchestration/federation/client-asks/client-ask-queue'
import {
  clientAskCallerBotId,
  clientAskRootSession
} from '../../../../orchestration/federation/client-asks/client-ask-root-session'
import {
  type ClientAskPayload,
  PeerMailMessageType
} from '../../../../../../shared/rpc-contract/orchestration/orchestration-peer-mail-params'
import { recordReceiptBeforeNudge } from './mutation-replay-nudge'
import type { SendParams } from './send-params'
import { peerMailLocalCaller } from './peer-mail-local-caller'
import { peerMailSendingAskers } from './peer-mail-sending-askers'
import { clientAskCard } from './client-ask-card'

const NOTHING_SENT = { effectsApplied: false } as const

/** `send --on-client`: an agent here messages an agent on a paired computer, which pulls the mail
 *  while it is connected and decides there whether its agent takes it. Its replies come back here. */
export async function sendClientAsk(args: {
  id?: string
  approved?: FileApproval
  params: z.infer<typeof SendParams> & { onClient: string }
  runtime: OrcaRuntimeService
  orchestrationCaller: OrchestrationEntryCaller | undefined
  attestedCaller: OrchestrationCompatibilityCallerAuthority | undefined
  orchestrationMutation: { callerFingerprint: string; requestId: string } | undefined
  recordMutationReceipt: ((receipt: unknown) => void) | undefined
}): Promise<unknown> {
  const { params, runtime } = args
  const to = params.to
  if (params.on !== undefined) {
    throw new OrchestrationError(
      'invalid_argument',
      '--on and --on-client name different machines; use one. Nothing was sent.',
      NOTHING_SENT
    )
  }
  if (!to || /^(run|dispatch|task):/.test(to) || to.startsWith('@')) {
    throw new OrchestrationError(
      'invalid_argument',
      `--on-client sends to one agent on that computer: --to bot:<name>${to ? `, not ${to}` : ''}. Nothing was sent.`,
      NOTHING_SENT
    )
  }
  const type = PeerMailMessageType.safeParse(params.type ?? 'status')
  if (!type.success) {
    throw new OrchestrationError(
      'invalid_argument',
      `--type ${params.type} can't go to another computer's agent. Use status, handoff or question. Nothing was sent.`,
      NOTHING_SENT
    )
  }
  if (params.payload !== undefined || params.chat !== undefined || params.item !== undefined) {
    throw new OrchestrationError(
      'invalid_argument',
      '--on-client carries a subject and body; --chat, --item and payload fields name work on this Orca only. Nothing was sent.',
      NOTHING_SENT
    )
  }
  const caller = peerMailLocalCaller({ ...args, from: params.from })
  const bindGroupPeerMail = prepareGroupPeerMailBinding(
    runtime,
    sessionCallerOf(args.orchestrationCaller)?.sessionId
  )
  const askers = await peerMailSendingAskers(runtime, args.orchestrationCaller, caller, { to })
  const cardFor = (
    computer: { installationId: string; computer: string },
    bots?: readonly { id: string; name: string }[]
  ) =>
    clientAskCard({
      asker: caller.address,
      to,
      type: params.type,
      subject: params.subject,
      client: computer,
      bots
    })
  let client: ReturnType<typeof requireListeningClient>
  try {
    client = requireListeningClient(
      runtime,
      params.onClient,
      'Nothing was sent.',
      clientAskCallerBotId(runtime, caller.address)
    )
  } catch (error) {
    // Offline: the asking chat's card says it wasn't sent, naming the computer if it pulled here before.
    cardFor({
      installationId: params.onClient,
      computer: lastClientAskName(runtime, params.onClient) ?? ''
    }).refused(error)
    throw error
  }
  const id = args.id ?? peerMailMessageId(args.orchestrationMutation)
  let fileOffer: z.infer<typeof ClientAskPayload>['fileOffer']
  if (params.files?.length) {
    if (!client.acceptsFiles || client.sharedBotId || !parseBotAddress(to)) {
      throw new OrchestrationError(
        'invalid_argument',
        '对方暂不支持文件直传，请检查连接并升级 Monica。',
        NOTHING_SENT
      )
    }
    const key = incomingId(client.deviceId)
    const approved = await checkOutgoing({
      runtime,
      serverKey: key,
      environmentId: key,
      pairing: `${client.fingerprint}:${client.installationId}`,
      paths: params.files,
      caller: caller.address,
      target: to,
      computer: runtime.readPairedDeviceName(client.deviceId) ?? undefined,
      full: client.full,
      approved: args.approved,
      refused: () => fileSendFailed(id, to, args.recordMutationReceipt),
      resume: (approved) => sendClientAsk({ ...args, id, approved })
    })
    if (!approved) {
      return pendingFiles(id, to, args.recordMutationReceipt)
    }
    fileOffer = await offerFiles(runtime, client, params.files, id, approved)
  }
  const card = cardFor(
    { installationId: client.installationId, computer: client.name },
    client.bots
  )
  const db = runtime.getOrchestrationDb()
  const environmentId = clientEnvironmentId(client.deviceId, client.installationId)
  const conversation = db.openHomePeerMailConversation({
    environmentId,
    peerFingerprint: client.fingerprint,
    localParty: caller.address,
    localPaneKey: caller.paneKey
  })
  const payload: z.infer<typeof ClientAskPayload> = {
    to,
    senderLabel: peerMailSenderLabel(runtime, caller.address),
    subject: params.subject,
    ...(params.body !== undefined ? { body: params.body } : {}),
    type: type.data,
    ...(params.priority ? { priority: params.priority } : {}),
    ...(params.threadId ? { threadId: params.threadId } : {}),
    sender: peerMailSender(runtime, caller.address),
    ...(askers ? { askers } : {}),
    ...(fileOffer ? { fileOffer } : {}),
    rootSession: clientAskRootSession(db, caller.address)
  }
  await bindGroupPeerMail(id)
  if (type.data === 'question') {
    // Kept until its answer or notice comes back, so an ended pairing can tell the asker none will;
    // recorded first, as `send --on` does, and forgotten if the queue refuses it.
    recordPeerQuestionOut(db, {
      messageId: id,
      conversationId: conversation.conversation_id,
      environmentId,
      peerFingerprint: client.fingerprint,
      asker: caller.address,
      threadId: params.threadId
    })
  }
  try {
    queueClientItem(db, {
      conversationId: conversation.conversation_id,
      messageId: id,
      kind: 'client_ask',
      payload
    })
  } catch (error) {
    forgetPeerQuestionOut(db, id)
    card.refused(error)
    throw error
  }
  card.write({ messageId: id })
  return recordReceiptBeforeNudge(
    args.recordMutationReceipt,
    {
      message: { id, to },
      client: client.name,
      ...(fileOffer
        ? {
            warnings: [
              {
                code: 'recipient_delivery_held',
                recipient: to,
                message: '请求已排队，附件待接收。请以对方的接单和回复为准。'
              }
            ]
          }
        : {}),
      ...(parseBotAddress(to) !== null && sentRequestAwaitsWord(type.data)
        ? { next: BOT_REQUEST_UNREAD_NOTE_PAIRED }
        : {})
    },
    () => notifyPeerMailQueued(db.db),
    { kind: 'messages', targets: [] }
  )
}
