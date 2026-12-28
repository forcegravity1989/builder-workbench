import { parseOrcaSessionAddress } from '../../../../../shared/agent-session/identity/orca-session-address'
import { readBotTurn } from '../../../rpc/methods/orchestration/messaging/bot-turn-read'
import { attachMutationReplayNudge } from '../../../rpc/orchestration/mutations/orchestration-mutation-receipt'
import { randomUUID, createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { basename } from 'node:path'
import type { OrcaRuntimeService } from '../../../orca-runtime'
import { OrchestrationError } from '../../orchestration-error'
import {
  getPairedServerAccess,
  getPairedServerAsk,
  holdPairedServerAsk,
  listPairedServerAsks,
  dropPairedServerAsk,
  type PairedServerAskRow
} from '../../db/federation/paired-server-asks-store'
import { notifyPairedServerCardsChanged } from './paired-server-card-notices'
import { remindOwner } from './remind-owner'
import { clientAskCallerBotId } from '../client-asks/client-ask-root-session'
import { checkMailFiles } from './file-limits'

export const fileKey = (key: string): string => `files:${key}`
export const digest = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex')
export type Attachment = { name: string; size: number; sha256: string }
export type FileApproval = {
  active?: () => boolean
  key: string
  target: string
  files: Attachment[]
}
type Job = {
  refused: () => void
  runtime: OrcaRuntimeService
  resume: () => Promise<unknown>
  timer: NodeJS.Timeout
}
// Only the human-readable summary goes to disk. A resumed send resolves the original
// destination again and verifies the exact bytes. No wire parameter can resume a job.
const jobs = new Map<string, Job>()
export function filePrompt(row: PairedServerAskRow): string | null {
  return row.message_id.startsWith('files:') && row.server_key.startsWith('files:')
    ? row.payload
    : null
}
export function clearExpiredFiles(runtime: OrcaRuntimeService): void {
  const db = runtime.getOrchestrationDb()
  for (const row of listPairedServerAsks(db, { state: 'card' })) {
    if (filePrompt(row) && jobs.get(row.message_id)?.runtime !== runtime) {
      dropPairedServerAsk(db, row.message_id)
    }
  }
}
export function settleFiles(
  runtime: Pick<OrcaRuntimeService, 'getOrchestrationDb'>,
  row: PairedServerAskRow,
  send: boolean
): void {
  const job = jobs.get(row.message_id)
  if (
    !dropPairedServerAsk(runtime.getOrchestrationDb(), row.message_id) ||
    !job ||
    job.runtime !== runtime
  ) {
    return
  }
  jobs.delete(row.message_id)
  clearTimeout(job.timer)
  if (send) {
    void job.resume().catch(job.refused)
  } else {
    job.refused()
  }
}
// Only an exact instruction on the current local turn counts. Quoted text, prior
// turns, automation, and an agent's own claim that the owner approved do not.
export function explicitFileInstruction(
  text: string,
  paths: string[],
  computer: string,
  target: string
): boolean {
  const recipients = [`${computer} 的 ${target}`, `${computer}/${target}`]
  return recipients.some((recipient) =>
    [
      `把${paths.join('、')}发给${recipient}`,
      `发送 ${paths.join(' ')} 给 ${recipient}`,
      `send ${paths.join(' ')} to ${recipient}`
    ].includes(text.trim())
  )
}

export async function checkOutgoing(args: {
  runtime: OrcaRuntimeService
  serverKey: string
  environmentId: string
  pairing: string
  target: string
  paths: string[]
  caller: string
  computer?: string
  approved?: FileApproval
  full?: () => boolean
  refused: () => void
  resume: (approved: FileApproval) => Promise<unknown>
}): Promise<FileApproval | null> {
  const { runtime, serverKey, environmentId, paths, target } = args
  const db = runtime.getOrchestrationDb()
  const key = JSON.stringify([serverKey, environmentId, args.pairing])
  if (args.approved) {
    if (args.approved.key !== key || args.approved.target !== target) {
      throw new OrchestrationError('request_mismatch', '收件电脑或 Bot 已变化，请重新发送。')
    }
    return args.approved
  }
  await checkMailFiles(paths)
  const files: Attachment[] = []
  for (const path of paths) {
    const bytes = await readFile(path)
    files.push({ name: basename(path), size: bytes.length, sha256: digest(bytes) })
  }
  const approval = { key, target, files }
  const access = getPairedServerAccess(db, fileKey(serverKey))
  if (args.full?.()) {
    return { ...approval, active: args.full }
  }
  if (access?.state === 'allowed' && access.environmentId === environmentId) {
    return {
      ...approval,
      active: () => {
        const row = getPairedServerAccess(db, fileKey(serverKey))
        return row?.state === 'allowed' && row.environmentId === environmentId
      }
    }
  }
  const session = parseOrcaSessionAddress(args.caller)
  if (session && args.computer) {
    const turn = (await readBotTurn(runtime, db, session).catch(() => null))?.turn
    if (
      turn?.typedByOwner &&
      !turn.actingOnRequestId &&
      !turn.readBack &&
      !turn.automationRun &&
      turn.request &&
      explicitFileInstruction(turn.request, paths, args.computer, target)
    ) {
      return approval
    }
  }
  const botId = clientAskCallerBotId(runtime, args.caller)
  if (!botId) {
    throw new OrchestrationError('invalid_argument', '请从本机 Bot 发起文件传输。')
  }
  const id = fileKey(randomUUID())
  const summary = `${target} 发送 ${files.length} 个文件（${files.map((f) => `${f.name} · ${f.size} B`).join('、')}）`
  holdPairedServerAsk(db, {
    message_id: id,
    server_key: fileKey(serverKey),
    environment_id: environmentId,
    bot_id: botId,
    conversation_id: id,
    root_session: 'files',
    payload: summary,
    state: 'card'
  })
  const timer = setTimeout(() => {
    const row = getPairedServerAsk(db, id)
    if (row) {
      settleFiles(runtime, row, false)
      notifyPairedServerCardsChanged(runtime)
    }
    jobs.delete(id)
  }, 15 * 60_000)
  timer.unref()
  jobs.set(id, { runtime, refused: args.refused, resume: () => args.resume(approval), timer })
  notifyPairedServerCardsChanged(runtime, [botId])
  remindOwner(runtime, botId, id, 'files')
  return null
}
export function fileSendFailed(id: string, to: string, record?: (receipt: unknown) => void): void {
  try {
    record?.(
      attachMutationReplayNudge(
        {
          message: { id, to },
          warnings: [
            { code: 'files_not_sent', recipient: to, message: '文件传输已取消或失败，未确认送达。' }
          ]
        },
        { kind: 'messages', targets: [] }
      )
    )
  } catch {
    console.warn('[peer mail] Could not settle file receipt', id)
  }
}
export function pendingFiles(id: string, to: string, record?: (receipt: unknown) => void): unknown {
  const receipt = {
    message: { id, to },
    warnings: [
      {
        code: 'recipient_delivery_held',
        recipient: to,
        message: '尚未发送，等待本机主人在 15 分钟内批准文件外发。'
      }
    ]
  }
  record?.(receipt)
  return receipt
}
