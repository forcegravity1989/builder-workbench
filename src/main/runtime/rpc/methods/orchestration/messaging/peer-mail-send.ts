import { setTimeout as delay } from 'node:timers/promises'
import {
  fileSendFailed,
  checkOutgoing,
  pendingFiles,
  type FileApproval
} from '../../../../orchestration/federation/paired-server-asks/outgoing-files'
import type { z } from 'zod'
import type { OrcaRuntimeService } from '../../../../orca-runtime'
import { prepareGroupPeerMailBinding } from '../../../../../bots/bot-group-peer-mail-binding'
import {
  sessionCallerOf,
  type OrchestrationEntryCaller
} from '../../../../orchestration/addressing/orchestration-caller-identity'
import type { OrchestrationCompatibilityCallerAuthority } from '../../../../orchestration/terminal-authority/orchestration-compatibility-authority'
import { OrchestrationError } from '../../../../orchestration/orchestration-error'
import {
  deliverPeerMail,
  peerMailMessageId,
  peerMailPairing,
  peerMailSender,
  peerMailSenderLabel,
  requirePeerMailServer
} from '../../../../orchestration/federation/peer-mail/peer-mail-delivery'
import type { RpcContext } from '../../../core'
import { parseBotAddress } from '../../../../../../shared/bot-roster'
import { recordReceiptBeforeNudge } from './mutation-replay-nudge'
import { peerMailLocalCaller } from './peer-mail-local-caller'
import { peerMailSendingAskers } from './peer-mail-sending-askers'
import { sendClientAsk } from './client-ask-send'
import type { SendParams } from './send-params'
import {
  BOT_REQUEST_UNREAD_NOTE_PAIRED,
  sentRequestAwaitsWord
} from '../../../../../bots/bot-request-pending-view'
import type { SendRecipientWarning } from './recipient-routing'
import { uploadPeerMailFiles } from './peer-mail-files'
import { PeerMailMessageType } from '../../../../../../shared/rpc-contract/orchestration/orchestration-peer-mail-params'
import {
  forgetPeerQuestionOut,
  recordPeerQuestionOut
} from '../../../../orchestration/federation/peer-mail/peer-questions-out'

const NOTHING_SENT = { effectsApplied: false } as const

/** `send --on <server>`: this Orca carries the mail and keeps the conversation the replies come back on. */
export async function sendPeerMail(args: {
  approved?: FileApproval
  id?: string
  params: z.infer<typeof SendParams> & { on: string }
  runtime: OrcaRuntimeService
  orchestrationCaller: OrchestrationEntryCaller | undefined
  attestedCaller: OrchestrationCompatibilityCallerAuthority | undefined
  orchestrationMutation: { callerFingerprint: string; requestId: string } | undefined
  recordMutationReceipt: ((receipt: unknown) => void) | undefined
}): Promise<unknown> {
  const { params, runtime } = args
  const to = params.to
  if (!to || /^(run|dispatch|task):/.test(to) || to.startsWith('@')) {
    throw new OrchestrationError(
      'invalid_argument',
      `--on sends to one agent or bot on that server: --to term_…, orca_session_id:… or bot:<name>${to ? `, not ${to}` : ''}. Nothing was sent.`,
      NOTHING_SENT
    )
  }
  const ordinaryType = PeerMailMessageType.safeParse(params.type ?? 'status')
  if (!ordinaryType.success) {
    throw new OrchestrationError(
      'invalid_argument',
      `--type ${params.type} requires Dispatch authority on its Run home. Send it through that Dispatch without --on. Nothing was sent.`,
      NOTHING_SENT
    )
  }
  const type = ordinaryType.data
  if (params.payload !== undefined) {
    throw new OrchestrationError(
      'invalid_argument',
      '--on carries a subject and body; payload fields such as --task-id or --report-path name work on this Orca only. Nothing was sent.',
      NOTHING_SENT
    )
  }
  const caller = peerMailLocalCaller({ ...args, from: params.from })
  const bindGroupPeerMail = prepareGroupPeerMailBinding(
    runtime,
    sessionCallerOf(args.orchestrationCaller)?.sessionId
  )
  const toBot =
    parseBotAddress(to) !== null || params.chat !== undefined || params.item !== undefined
  const server = await requirePeerMailServer(runtime, params.on, toBot, type)
  const askers = await peerMailSendingAskers(runtime, args.orchestrationCaller, caller, {
    ...params,
    to
  })
  const id = args.id ?? peerMailMessageId(args.orchestrationMutation)
  let approval: FileApproval | undefined
  if (params.files?.length) {
    if (!server.takesFiles || server.sharedHost || !parseBotAddress(to) || params.chat) {
      throw new OrchestrationError(
        'invalid_argument',
        '请指定支持文件直传的电脑和 Bot 或事项，双方需升级 Monica。',
        NOTHING_SENT
      )
    }
    const granted = await checkOutgoing({
      runtime,
      serverKey: server.peerFingerprint,
      environmentId: server.environmentId,
      pairing: peerMailPairing(server),
      paths: params.files,
      caller: caller.address,
      target: to,
      computer: server.name,
      approved: args.approved,
      refused: () => fileSendFailed(id, to, args.recordMutationReceipt),
      resume: (approved) => sendPeerMail({ ...args, id, approved })
    })
    if (!granted) {
      return pendingFiles(id, to, args.recordMutationReceipt)
    }
    approval = granted
  }
  const conversation = runtime.getOrchestrationDb().openHomePeerMailConversation({
    environmentId: server.environmentId,
    peerFingerprint: peerMailPairing(server),
    localParty: caller.address,
    localPaneKey: caller.paneKey
  })
  const warnings: SendRecipientWarning[] = []
  const message = {
    id,
    to,
    senderLabel: peerMailSenderLabel(runtime, caller.address),
    subject: params.subject,
    body: params.body,
    type,
    priority: params.priority,
    threadId: params.threadId,
    chat: params.chat,
    item: params.item,
    sender: peerMailSender(runtime, caller.address),
    ...(askers ? { askers } : {})
  }
  const db = runtime.getOrchestrationDb()
  await bindGroupPeerMail(id)
  if (type === 'question') {
    // Kept until its answer or notice comes back, so an unpair can tell the asker none will;
    // recorded first, so an answer pulled before delivery returns still settles it.
    recordPeerQuestionOut(db, {
      messageId: id,
      conversationId: conversation.conversation_id,
      environmentId: server.environmentId,
      peerFingerprint: conversation.peer_fingerprint,
      asker: caller.address,
      threadId: params.threadId
    })
  }
  try {
    const send = async (home?: string) => {
      const attachments =
        approval && home
          ? await uploadPeerMailFiles(runtime, server, params, approval, home)
          : undefined
      const held = await deliverPeerMail(runtime, server, conversation, { ...message, attachments })
      warnings.push(...held)
    }
    if (approval) {
      const prepare = async () => {
        const result = await runtime.callOrchestrationWorkerServer(
          server.environmentId,
          'orchestration.peerMailDeliver',
          {
            ...message,
            messageId: id,
            conversationId: conversation.conversation_id,
            preparing: true
          },
          15000,
          undefined,
          { expectedEnvironmentPairingRevision: server.pairingRevision }
        )
        if (
          !result ||
          typeof result !== 'object' ||
          !('chatId' in result) ||
          (result.chatId !== null && typeof result.chatId !== 'string')
        ) {
          throw new OrchestrationError('invalid_argument', '对方不支持文件直传。')
        }
        return result.chatId
      }
      const chat = await prepare()
      if (chat) {
        await send(chat)
      } else {
        warnings.push({
          code: 'recipient_delivery_held',
          recipient: to,
          message: '等待对方接收任务，文件尚未上传。'
        })
        void (async () => {
          for (let i = 0; i < 300; i++) {
            await delay(3000)
            const home = await prepare()
            if (home) {
              warnings.length = 0
              await send(home)
              recordReceiptBeforeNudge(
                args.recordMutationReceipt,
                {
                  message: { id, to },
                  server: server.name,
                  ...(warnings.length ? { warnings } : {})
                },
                () => runtime.ensureOrchestrationPeerMailRelay(server.environmentId),
                { kind: 'federation', environmentId: server.environmentId }
              )
              return
            }
          }
          throw new OrchestrationError('invalid_argument', '文件等待超时。')
        })().catch(() => {
          fileSendFailed(id, to, args.recordMutationReceipt)
          if (type === 'question') {
            forgetPeerQuestionOut(db, id)
          }
        })
        const pending = { message: { id, to }, server: server.name, warnings: [...warnings] }
        args.recordMutationReceipt?.(pending)
        runtime.ensureOrchestrationPeerMailRelay(server.environmentId)
        return pending
      }
    } else {
      await send()
    }
  } catch (error) {
    if (type === 'question') {
      forgetPeerQuestionOut(db, id)
    }
    throw error
  }
  return recordReceiptBeforeNudge(
    args.recordMutationReceipt,
    {
      message: { id, to },
      server: server.name,
      ...(toBot && sentRequestAwaitsWord(type) ? { next: BOT_REQUEST_UNREAD_NOTE_PAIRED } : {}),
      ...(warnings.length > 0 ? { warnings } : {})
    },
    () => runtime.ensureOrchestrationPeerMailRelay(server.environmentId),
    { kind: 'federation', environmentId: server.environmentId }
  )
}

type SendInput = z.infer<typeof SendParams>

/** `send --on` goes to the paired server and `send --on-client` to a paired computer; every other
 *  send, and every replay, runs `send`. */
export function withPeerMailSend<R>(
  send: (params: SendInput, ctx: RpcContext) => Promise<R>
): (params: SendInput, ctx: RpcContext) => Promise<unknown> {
  return async (params, ctx) => {
    const { on, onClient } = params
    if ((on === undefined && onClient === undefined) || ctx.replayedMutationReceipt !== undefined) {
      return await send(params, ctx)
    }
    const attested = ctx.orchestrationCompatibilityCallerAuthority
    if (onClient !== undefined) {
      return sendClientAsk({
        params: { ...params, onClient },
        runtime: ctx.runtime,
        orchestrationCaller: ctx.orchestrationCaller,
        attestedCaller: attested?.terminalHandle === params.from ? attested : undefined,
        orchestrationMutation: ctx.orchestrationMutation,
        recordMutationReceipt: ctx.recordMutationReceipt
      })
    }
    if (on === undefined) {
      return await send(params, ctx)
    }
    return await sendPeerMail({
      params: { ...params, on },
      runtime: ctx.runtime,
      orchestrationCaller: ctx.orchestrationCaller,
      attestedCaller: attested?.terminalHandle === params.from ? attested : undefined,
      orchestrationMutation: ctx.orchestrationMutation,
      recordMutationReceipt: ctx.recordMutationReceipt
    })
  }
}
