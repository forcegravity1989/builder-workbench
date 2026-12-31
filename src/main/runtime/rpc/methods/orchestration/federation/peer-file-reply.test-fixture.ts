import {
  downloadChunk,
  offerFiles
} from '../../../../orchestration/federation/paired-server-asks/peer-file-transfer'
import {
  digest,
  fileKey,
  explicitFileInstruction
} from '../../../../orchestration/federation/paired-server-asks/outgoing-files'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, vi } from 'vitest'
import { agentSessionAttachmentStoreRoot } from '../../../../../native-chat/agent-session-attachments/agent-session-attachment-references'
import { AgentSessionAttachmentStore } from '../../../../../native-chat/agent-session-attachments/agent-session-attachment-store'
import { setAgentSessionAttachmentStore } from '../../../../../native-chat/agent-session-attachments/agent-session-attachment-store-registry'
import { clientAskPullStarted } from '../../../../orchestration/federation/client-asks/client-ask-listeners'
import { rememberBotSend } from '../../../../orchestration/federation/peer-mail/bot-reply-link'
import * as attachmentUpload from '../../../../../ipc/agent-attachments/agent-session-attachment-upload'
import { setPairedServerAccess } from '../../../../orchestration/db/federation/paired-server-asks-store'
import { replyOverPeerMail } from '../messaging/peer-mail-reply'
import {
  ASKER,
  DOCS_HOME,
  sessionCaller,
  type usePairedServerRig
} from './paired-server-rig.test-fixture'

export async function checkFileReply(
  rig: ReturnType<typeof usePairedServerRig>,
  scenario: 'received' | 'expired' | 'restarted'
): Promise<void> {
  const { server, computer } = rig
  const dir = mkdtempSync(join(tmpdir(), 'peer-reply-'))
  const path = join(dir, 'report.bin')
  const bytes = Buffer.alloc(204801, 123)
  writeFileSync(path, bytes)
  const store = new AgentSessionAttachmentStore(agentSessionAttachmentStoreRoot(dir), {
    hasSession: () => true
  })
  const saved = vi.spyOn(store, 'storeWith')
  const claim = vi.fn(async () => {})
  setAgentSessionAttachmentStore(store, claim)
  try {
    const fingerprint = rig.state.pairing
    const { conversation_id: conversationId } = computer.db.openHomePeerMailConversation({
      environmentId: 'env_s',
      peerFingerprint: fingerprint,
      localParty: DOCS_HOME,
      localPaneKey: null
    })
    const original = server.db.insertPeerMailMessage({
      conversationId,
      peerFingerprint: fingerprint,
      remoteParty: DOCS_HOME,
      message: { id: 'msg_111111111111', subject: 'Report', from: 'Docs', to: ASKER }
    }).message!
    rememberBotSend(computer.db, conversationId, original.id)
    vi.spyOn(server.runtime, 'readPairedDeviceName').mockReturnValue('Computer')
    clientAskPullStarted(
      server.runtime,
      { deviceId: 'device_a', fingerprint, full: () => true },
      { installationId: 'install_a', session: 'session_a', name: 'Computer', acceptsFiles: true }
    )
    const mutation = {
      callerFingerprint: 'local',
      requestId: 'file-reply',
      method: 'orchestration.reply',
      payloadHash: 'reply'
    }
    server.db.beginMutationReceipt(mutation)
    const receipt = () =>
      JSON.parse(rig.server.db.getMutationReceipt('local', 'file-reply')?.receipt ?? 'null')
    if (scenario === 'expired') {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    }
    const pending = await replyOverPeerMail({
      runtime: server.runtime,
      original,
      route: server.db.getPeerMailMessage(original.id)!,
      params: { files: [path], body: 'Report ready' },
      orchestrationCaller: sessionCaller(ASKER),
      orchestrationMutation: mutation,
      recordMutationReceipt: (value) => {
        server.db.completeMutationReceipt({ ...mutation, receipt: JSON.stringify(value) })
      }
    })
    expect(pending).toMatchObject({
      fileDelivery: 'pending',
      warnings: [{ code: 'recipient_delivery_held' }]
    })
    expect(receipt()).toMatchObject({ fileDelivery: 'pending' })
    const id = String(receipt().message.id)
    if (scenario === 'expired') {
      vi.advanceTimersByTime(15 * 60_000)
      vi.useRealTimers()
    } else if (scenario === 'restarted') {
      rig.restartServer()
      vi.spyOn(rig.server.runtime, 'readPairedDeviceName').mockReturnValue('Computer')
    } else {
      // Lose the first ACK. The next pull must use the stored result, not the consumed token.
      vi.spyOn(server.db, 'acknowledgeFederationRelay').mockImplementationOnce(() => {
        throw new Error('lost ACK')
      })
    }
    computer.runtime.ensureOrchestrationFederationRelay()
    await vi.waitFor(
      () => expect(receipt().fileDelivery).toBe(scenario === 'received' ? 'received' : 'failed'),
      { timeout: 5000 }
    )
    const inbound = computer.db.getMessageById(id)!
    const notices = rig.server.db.getUnreadMessages(ASKER).filter((row) => row.body.includes(id))
    expect(notices).toHaveLength(1)
    expect(rig.server.db.listPendingFederationRelay(conversationId, 'to_home')).toHaveLength(0)
    if (scenario === 'received') {
      expect(receipt().warnings).toBeUndefined()
      expect(notices[0]?.subject).toBe('对方已接收附件')
      expect(saved).toHaveBeenCalledOnce()
      const stored = await saved.mock.results[0]!.value
      expect(readFileSync(stored)).toEqual(bytes)
      expect(inbound.body).toContain('Report ready')
      expect(claim).toHaveBeenCalledWith(sessionCaller(DOCS_HOME).orcaSessionId, expect.anything())
    } else {
      expect(receipt().warnings[0].code).toBe('files_not_sent')
      expect(notices[0]?.subject).toBe('附件未确认送达')
      expect(inbound.body).toContain('附件传输失败')
      expect(inbound.body).not.toContain('Report ready')
      expect(claim).not.toHaveBeenCalled()
    }
  } finally {
    vi.useRealTimers()
    setAgentSessionAttachmentStore(null)
    rmSync(dir, { recursive: true, force: true })
  }
}

export async function checkOneTimeOffer(rig: ReturnType<typeof usePairedServerRig>): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'paired-file-'))
  try {
    const path = join(dir, 'report.bin')
    const data = Buffer.from([0, 1, 128, 255, 0])
    writeFileSync(path, data)
    const { runtime } = rig.server
    vi.spyOn(runtime, 'readPairedDeviceName').mockReturnValue('Laptop')
    const approval = {
      key: 'desktop',
      target: 'bot:Docs',
      files: [{ name: 'report.bin', size: data.length, sha256: digest(data) }]
    }
    const client = { deviceId: 'a', fingerprint: 'pair-a' }
    const { token } = await offerFiles(runtime, client, [path], 'request', approval)
    const pull = { token, messageId: 'request', index: 0, offset: 0 }
    expect(() => downloadChunk(runtime, 'pair-b', 'a', pull)).toThrow()
    expect(() => downloadChunk(runtime, 'pair-a', 'b', pull)).toThrow()
    expect(() => downloadChunk(runtime, 'pair-a', 'a', { ...pull, messageId: 'another' })).toThrow()
    expect(Buffer.from(downloadChunk(runtime, 'pair-a', 'a', pull), 'base64')).toEqual(data)
    expect(() => downloadChunk(runtime, 'pair-a', 'a', pull)).toThrow()
    let full = true
    const downgraded = await offerFiles(runtime, client, [path], 'request', {
      ...approval,
      active: () => full
    })
    full = false
    expect(() =>
      downloadChunk(runtime, 'pair-a', 'a', { ...pull, token: downgraded.token })
    ).toThrow()
    writeFileSync(path, 'other')
    await expect(offerFiles(runtime, client, [path], 'request', approval)).rejects.toThrow()
    expect(
      explicitFileInstruction(`把${path}发给Laptop 的 bot:Docs`, [path], 'Laptop', 'bot:Docs')
    ).toBe(true)
    expect(
      explicitFileInstruction(`不要把${path}发给Laptop 的 bot:Docs`, [path], 'Laptop', 'bot:Docs')
    ).toBe(false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

// Use the same live client-ask rig as a text answer. Only the upload transport and journal
// owner are replaced; request routing, return RPC, attachment store and both databases are real.
export async function checkUploadedReplies(
  rig: ReturnType<typeof usePairedServerRig>
): Promise<void> {
  const { computer, server } = rig
  setPairedServerAccess(computer.db, {
    serverKey: fileKey('fingerprint_s'),
    environmentId: 'env_s',
    state: 'allowed'
  })
  const dir = mkdtempSync(join(tmpdir(), 'uploaded-reply-'))
  const path = join(dir, 'report.bin')
  const bytes = Buffer.from([0, 13, 255, 10])
  writeFileSync(path, bytes)
  const chatId = sessionCaller(ASKER).orcaSessionId
  const store = new AgentSessionAttachmentStore(agentSessionAttachmentStoreRoot(dir), {
    hasSession: () => true,
    claimingSessions: async () => [chatId]
  })
  const claim = vi.fn(async () => {})
  setAgentSessionAttachmentStore(store, claim)
  const upload = vi
    .spyOn(attachmentUpload, 'uploadBufferWith')
    .mockImplementation(async (_call, sessionId, name, buffer) => {
      expect(sessionId).toBe(chatId)
      return { path: await store.storeFile(name, buffer), name, byteLength: buffer.length }
    })
  const ack = vi.spyOn(computer.db, 'acknowledgeFederationRelay')
  try {
    for (const fail of [false, true]) {
      const sent = await rig.ask({ subject: fail ? 'Claim refused' : 'Claim approved' })
      const originalId = sent.message.id
      await vi.waitFor(() => expect(computer.db.getPeerMailMessage(originalId)).toBeDefined())
      const mutation = {
        callerFingerprint: 'local',
        requestId: originalId,
        method: 'orchestration.reply',
        payloadHash: 'upload'
      }
      const receipt = () =>
        JSON.parse(computer.db.getMutationReceipt('local', originalId)?.receipt ?? 'null')
      computer.db.beginMutationReceipt(mutation)
      claim.mockClear()
      if (fail) {
        claim.mockRejectedValueOnce(new Error('claim refused'))
      }
      ack.mockClear()
      ack.mockImplementationOnce(() => {
        throw new Error('lost upload ACK')
      })
      const pending = await replyOverPeerMail({
        runtime: computer.runtime,
        original: computer.db.getMessageById(originalId)!,
        route: computer.db.getPeerMailMessage(originalId)!,
        params: { files: [path], body: 'Attached report' },
        orchestrationCaller: sessionCaller(DOCS_HOME),
        orchestrationMutation: mutation,
        recordMutationReceipt: (value) => {
          computer.db.completeMutationReceipt({ ...mutation, receipt: JSON.stringify(value) })
        }
      })
      expect(pending).toMatchObject({
        fileDelivery: 'pending',
        warnings: [{ code: 'recipient_delivery_held' }]
      })
      await vi.waitFor(() => expect(receipt().fileDelivery).toBe(fail ? 'failed' : 'received'), {
        timeout: 3500
      })
      const id = String(receipt().message.id)
      const returned = server.db.getMessageById(id)!
      expect(ack.mock.calls.length).toBeGreaterThanOrEqual(2)
      expect(claim).toHaveBeenCalledOnce()
      const notices = computer.db
        .getUnreadMessages(DOCS_HOME)
        .filter((row) => row.body.includes(id))
      expect(notices).toHaveLength(1)
      if (fail) {
        expect(receipt().warnings[0].code).toBe('files_not_sent')
        expect(notices[0]?.subject).toBe('附件未确认送达')
        expect(returned.body).toContain('附件接收失败')
        expect(returned.body).not.toContain('Attached report')
      } else {
        expect(receipt().warnings).toBeUndefined()
        expect(notices[0]?.subject).toBe('对方已接收附件')
        const stored = await upload.mock.results[0]!.value
        expect(readFileSync(stored.path)).toEqual(bytes)
        expect(returned.body).toContain(stored.path)
      }
    }
    expect(upload).toHaveBeenCalledTimes(2)
  } finally {
    ack.mockRestore()
    upload.mockRestore()
    setAgentSessionAttachmentStore(null)
    rmSync(dir, { recursive: true, force: true })
  }
}
