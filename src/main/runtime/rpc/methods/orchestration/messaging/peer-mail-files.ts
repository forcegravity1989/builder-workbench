import { readFile } from 'node:fs/promises'
import { basename } from 'node:path'
import { z } from 'zod'
import { lazyZodSchema } from '../../../../../../shared/schema/lazy-zod-schema'
import {
  digest,
  type FileApproval
} from '../../../../orchestration/federation/paired-server-asks/outgoing-files'
import { parseBotAddress } from '../../../../../../shared/bot-roster'
import { uploadBufferWith } from '../../../../../ipc/agent-attachments/agent-session-attachment-upload'
import type { OrchestrationWorkerServer } from '../../../../orchestration/federation/environment-transport'
import { OrchestrationError } from '../../../../orchestration/orchestration-error'
import type { OrcaRuntimeService } from '../../../../orca-runtime'

const CALL_TIMEOUT_MS = 30_000
const ShownItem = lazyZodSchema(() =>
  z.object({ item: z.object({ chat: z.object({ id: z.string().min(1) }) }) })
)

function refused(message: string): OrchestrationError {
  return new OrchestrationError('invalid_argument', `${message} Nothing was sent.`, {
    effectsApplied: false
  })
}

/** The paired Orca's store paths for `files`, in order; undefined when there are none. */
export async function uploadPeerMailFiles(
  runtime: Pick<OrcaRuntimeService, 'callOrchestrationWorkerServer'>,
  server: OrchestrationWorkerServer,
  params: { to?: string; item?: string; files?: string[] },
  approval: FileApproval,
  home: string
): Promise<string[] | undefined> {
  const files = params.files ?? []
  if (files.length === 0) {
    return undefined
  }
  if ((params.to && !parseBotAddress(params.to)) || !approval) {
    throw refused('请选择目标 Bot 并确认文件。')
  }
  const call = (method: string, params: unknown) =>
    runtime.callOrchestrationWorkerServer(
      server.environmentId,
      method,
      params,
      CALL_TIMEOUT_MS,
      undefined,
      {
        expectedEnvironmentPairingRevision: server.pairingRevision
      }
    )
  // Uploads belong to the item's chat there, which the item names.
  const shown =
    params.item === undefined
      ? { success: true as const, data: { item: { chat: { id: home } } } }
      : ShownItem.safeParse(
          await call('bots.items.owner.show', { item: params.item, newest: true })
        )
  if (!shown.success) {
    throw refused(`${server.name} didn't say which chat item ${params.item} is in.`)
  }
  // Validate the entire batch before opening the first upload. A second check
  // below pins the bytes used for each upload even if the file is replaced.
  for (const [i, path] of files.entries()) {
    if (digest(await readFile(path)) !== approval.files[i]?.sha256) {
      throw refused('待发送文件已变化。')
    }
  }
  const stored: string[] = []
  for (const [index, path] of files.entries()) {
    const buffer = await readFile(path)
    if (
      (approval.active && !approval.active()) ||
      digest(buffer) !== approval.files[index]?.sha256
    ) {
      throw refused(`${basename(path)} changed while it was sent.`)
    }
    const { path: storedPath } = await uploadBufferWith(
      call,
      shown.data.item.chat.id,
      basename(path),
      buffer
    )
    stored.push(storedPath)
  }
  return stored
}
