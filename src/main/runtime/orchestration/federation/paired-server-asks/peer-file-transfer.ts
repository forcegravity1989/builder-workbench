import { parseAgentSessionAttachmentStorePath } from '../../../../native-chat/agent-session-attachments/agent-session-attachment-references'
import { parseOrcaSessionAddress } from '../../../../../shared/agent-session/identity/orca-session-address'
import { formatNativeChatFileReference } from '../../../../../shared/native-chat/input/composer/agent-image-paste'
import { admitBotItemCommentAttachments } from '../../../../bots/bot-item-comment-attachments'
import { randomUUID } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { z } from 'zod'
import { sanitizeAgentSessionAttachmentName } from '../../../../../shared/agent-session/agent-session-attachments'
import type { PeerFileOffer } from '../../../../../shared/rpc-contract/orchestration/orchestration-peer-mail-params'
import {
  getAgentSessionAttachmentClaimer,
  getAgentSessionAttachmentStore
} from '../../../../native-chat/agent-session-attachments/agent-session-attachment-store-registry'
import type { OrcaRuntimeService } from '../../../orca-runtime'
import { OrchestrationError } from '../../orchestration-error'
import { peerMailPairing } from '../peer-mail/peer-mail-delivery'
import { digest, type FileApproval } from './outgoing-files'
import { checkMailFiles } from './file-limits'

const CHUNK = 192 * 1024
const LIMIT = 128 * 1024 * 1024
type Offer = {
  active?: () => boolean
  messageId: string
  runtime: OrcaRuntimeService
  deviceId: string
  fingerprint: string
  data: Buffer[]
}
const offers = new Map<string, Offer>()
function refused(): never {
  throw new OrchestrationError(
    'invalid_argument',
    '文件已更改、超过传输限制或配对已失效，请重新发送。'
  )
}

// A listening client cannot be dialled. Keep only the approved bytes, never a path it can ask us to read.
export async function offerFiles(
  runtime: OrcaRuntimeService,
  client: { deviceId: string; fingerprint: string },
  paths: string[],
  messageId: string,
  approval: FileApproval
): Promise<PeerFileOffer> {
  if (approval.files.reduce((sum, f) => sum + f.size, 0) > LIMIT) {
    refused()
  }
  const token = randomUUID()
  const data: Buffer[] = []
  for (const [i, path] of paths.entries()) {
    const bytes = await readFile(path)
    if (digest(bytes) !== approval.files[i]?.sha256) {
      refused()
    }
    data.push(bytes)
  }
  const total = [...offers.values()]
    .flatMap((item) => item.data)
    .concat(data)
    .reduce((n, b) => n + b.length, 0)
  if (total > LIMIT || offers.size >= 64 || !runtime.readPairedDeviceName(client.deviceId)) {
    refused()
  }
  if (approval.active && !approval.active()) {
    refused()
  }
  offers.set(token, {
    active: approval.active,
    messageId,
    runtime,
    deviceId: client.deviceId,
    fingerprint: client.fingerprint,
    data
  })
  setTimeout(() => offers.delete(token), 15 * 60_000).unref()
  return { token, files: approval.files }
}

export function removeOffers(
  runtime: OrcaRuntimeService,
  deviceId: string,
  messageId?: string
): void {
  for (const [token, offer] of offers) {
    if (
      offer.runtime === runtime &&
      offer.deviceId === deviceId &&
      (!messageId || offer.messageId === messageId)
    ) {
      offers.delete(token)
    }
  }
}

export function downloadChunk(
  runtime: OrcaRuntimeService,
  fingerprint: string,
  deviceId: string,
  request: { messageId: string; token: string; index: number; offset: number }
): string {
  const offer = offers.get(request.token)
  if (offer?.active && !offer.active()) {
    offers.delete(request.token)
    refused()
  }
  const bytes = offer?.data[request.index]
  if (
    !offer ||
    offer.messageId !== request.messageId ||
    offer.runtime !== runtime ||
    offer.deviceId !== deviceId ||
    offer.fingerprint !== fingerprint ||
    !bytes ||
    request.offset > bytes.length ||
    !runtime.readPairedDeviceName(deviceId)
  ) {
    refused()
  }
  if (request.index === offer.data.length - 1 && request.offset + CHUNK >= bytes.length) {
    offers.delete(request.token)
  }
  return bytes.subarray(request.offset, request.offset + CHUNK).toString('base64')
}

export async function receiveFiles(
  runtime: OrcaRuntimeService,
  environmentId: string,
  pairing: string,
  messageId: string,
  offer: PeerFileOffer,
  active: () => boolean
): Promise<string[]> {
  const server = await runtime.resolveOrchestrationWorkerServer(environmentId)
  if (
    peerMailPairing(server) !== pairing ||
    server.sharedHost ||
    offer.files.reduce((n, f) => n + f.size, 0) > LIMIT
  ) {
    refused()
  }
  await runtime.ensureStructuredAgentSessionHost()
  const store = getAgentSessionAttachmentStore()
  if (!store) {
    refused()
  }
  const paths: string[] = []
  for (const [index, file] of offer.files.entries()) {
    const bytes = Buffer.alloc(file.size)
    for (let offset = 0; offset < file.size || offset === 0; offset += CHUNK) {
      if (!active()) {
        refused()
      }
      const response = await runtime.callOrchestrationWorkerServer(
        environmentId,
        'orchestration.peerMailPull',
        { download: { messageId, token: offer.token, index, offset } },
        30000,
        undefined,
        { expectedEnvironmentPairingRevision: server.pairingRevision }
      )
      const chunk = Buffer.from(
        z.object({ chunk: z.string().max((CHUNK * 4) / 3) }).parse(response).chunk,
        'base64'
      )
      if (chunk.length !== Math.min(file.size - offset, CHUNK)) {
        refused()
      }
      chunk.copy(bytes, offset)
    }
    if (!active() || digest(bytes) !== file.sha256) {
      refused()
    }
    paths.push(
      await store.storeWith(sanitizeAgentSessionAttachmentName(file.name), (part) =>
        writeFile(part, bytes)
      )
    )
  }
  await checkMailFiles(paths)
  return paths
}

export function requireStoredFiles(paths: readonly string[]): void {
  const store = getAgentSessionAttachmentStore()
  if (!store || paths.some((path) => !parseAgentSessionAttachmentStorePath(store.rootDir, path))) {
    refused()
  }
}

export async function requireUploadSession(
  paths: readonly string[],
  session: string
): Promise<void> {
  const store = getAgentSessionAttachmentStore()
  if (!store) {
    refused()
  }
  for (const path of paths) {
    if (!(await store.claimingSessions(path)).includes(session)) {
      refused()
    }
  }
}

export async function claimReplyFiles(
  runtime: OrcaRuntimeService,
  party: string | null,
  paths: string[],
  uploaded = false
): Promise<string> {
  const sessionId = parseOrcaSessionAddress(party)
  if (!sessionId) {
    refused()
  }
  await runtime.ensureStructuredAgentSessionHost()
  requireStoredFiles(paths)
  if (uploaded) {
    await requireUploadSession(paths, sessionId)
  }
  const store = getAgentSessionAttachmentStore()
  if (!store) {
    refused()
  }
  const { text, claimed } = await admitBotItemCommentAttachments(
    {
      store,
      claim: getAgentSessionAttachmentClaimer(),
      local: false,
      chat: async () => ({ sessionId, title: null })
    },
    paths.map(formatNativeChatFileReference).join('\n'),
    []
  )
  if (
    !claimed ||
    claimed.sessionId !== sessionId ||
    paths.some((path) => {
      const upload = parseAgentSessionAttachmentStorePath(store.rootDir, path)
      return !upload || !claimed.uploadIds.has(upload.uploadId)
    })
  ) {
    refused()
  }
  return text
}
