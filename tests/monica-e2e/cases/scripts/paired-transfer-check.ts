import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { makeTestBot } from '../../../../src/shared/bots/bot.test-fixture'
import { AgentSessionAttachmentStore } from '../../../../src/main/native-chat/agent-session-attachments/agent-session-attachment-store'
import { agentSessionAttachmentStoreRoot } from '../../../../src/main/native-chat/agent-session-attachments/agent-session-attachment-references'
import { setAgentSessionAttachmentStore } from '../../../../src/main/native-chat/agent-session-attachments/agent-session-attachment-store-registry'
import { admitPairedServerAsks } from '../../../../src/main/runtime/orchestration/federation/paired-server-asks/paired-server-ask-admission'
import { checkOutgoing } from '../../../../src/main/runtime/orchestration/federation/paired-server-asks/outgoing-files'
import {
  claimReplyFiles,
  downloadChunk,
  offerFiles,
  receiveFiles
} from '../../../../src/main/runtime/orchestration/federation/paired-server-asks/peer-file-transfer'
import {
  OrchestrationDb,
  fileKey,
  generateId,
  getPairedServerAccess,
  getPairedServerAsk,
  importPairedServerItem,
  setPairedServerAccess,
  updateBot
} from './team-access-handlers'

async function check(root: string) {
  const db = new OrchestrationDb(':memory:')
  const store = new AgentSessionAttachmentStore(agentSessionAttachmentStoreRoot(root), {
    hasSession: () => true
  })
  const claims: string[] = []
  setAgentSessionAttachmentStore(store, async (session) => {
    claims.push(session)
  })
  const source = {
    serverKey: 'origin',
    environmentId: 'visitor',
    serverName: '协作者',
    pairing: 'paired',
    wire: { session: 'pull', installationId: randomUUID(), name: '协作者' }
  }
  const client = { deviceId: 'receiver', fingerprint: source.pairing }
  const permissions = [source.serverKey, fileKey(source.serverKey)]
  for (const serverKey of permissions) {
    setPairedServerAccess(db, { serverKey, environmentId: source.environmentId, state: 'allowed' })
  }
  const readAccess = () => permissions.map((key) => getPairedServerAccess(db, key))
  const saved = readAccess()
  assert.deepEqual(
    saved.map((item) => item?.state),
    ['allowed', 'allowed']
  )
  let writer = makeTestBot({
    id: 'writer',
    name: '起草',
    teamVisibility: 'team',
    folderWorkspaceId: 'draft'
  })
  const review = makeTestBot({
    id: 'review',
    name: '校对',
    teamVisibility: 'team',
    folderWorkspaceId: 'proof'
  })
  const chunks: number[] = []
  let revokeAtFirstRead = false
  const receiver = {
    bots: {
      list: () => [writer, review],
      enabled: () => true,
      update: async (id: string, apply: (bot: typeof writer) => Partial<typeof writer>) => {
        assert.equal(id, writer.id)
        writer = { ...writer, ...apply(writer) }
        return writer
      }
    },
    getOrchestrationDb: () => db,
    readMachineName: () => '接收端',
    notifyBotsChanged: () => {},
    ensureStructuredAgentSessionHost: async () => {},
    resolveOrchestrationWorkerServer: async (environmentId: string) => {
      assert.equal(environmentId, source.environmentId)
      return {
        environmentId,
        peerFingerprint: source.serverKey,
        homePeerFingerprint: source.pairing,
        name: source.serverName
      }
    },
    // Use the real one-use offer and chunk reader. Only the transport is local.
    callOrchestrationWorkerServer: async (
      id: string,
      method: string,
      params: { download: Parameters<typeof downloadChunk>[3] }
    ) => {
      assert.equal(id, source.environmentId)
      assert.equal(method, 'orchestration.peerMailPull')
      const chunk = downloadChunk(sender, client.fingerprint, client.deviceId, params.download)
      chunks.push(Buffer.from(chunk, 'base64').length)
      if (revokeAtFirstRead && chunks.length === 1) {
        await visibility('personal')
      }
      return { chunk }
    }
  }
  type Runtime = Parameters<typeof importPairedServerItem>[0]
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: real in-memory admissions backed by an isolated bot directory and an in-process file transport.
  const runtime = receiver as unknown as Runtime
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the source offer resolves just this one test device.
  const sender = {
    readPairedDeviceName: (id: string) => (id === client.deviceId ? '接收端' : null)
  } as unknown as Runtime
  async function visibility(teamVisibility: 'personal' | 'team') {
    await updateBot(
      { botId: writer.id, updates: { teamVisibility } },
      { runtime, caller: { kind: 'desktop' } }
    )
    assert.equal(writer.teamVisibility, teamVisibility)
  }
  const bytes = Buffer.alloc(400001, 75)
  const file = path.join(root, 'source.bin')
  writeFileSync(file, bytes, { flag: 'wx' })
  const makeOffer = async (id: string, target: string) => {
    const approval = await checkOutgoing({
      runtime,
      serverKey: source.serverKey,
      environmentId: source.environmentId,
      pairing: source.pairing,
      target,
      paths: [file],
      caller: 'test',
      refused: () => assert.fail('unexpected refusal'),
      resume: async () => assert.fail('approval unexpectedly requested')
    })
    assert(approval)
    return offerFiles(sender, client, [file], id, approval)
  }
  // Store the delivered conversation alongside the actual claimed attachment so
  // withdrawal must preserve both. The journal writer records its claimant here.
  async function delivered(bot: typeof writer) {
    const session = randomUUID()
    const party = `orca_session_id:${session}`
    const id = generateId('msg')
    const conversationId = generateId('peerconv')
    const offer = await makeOffer(id, `bot:${bot.id}`)
    const paths = await receiveFiles(
      runtime,
      source.environmentId,
      source.pairing,
      id,
      offer,
      () => true
    )
    assert.equal(paths.length, 1)
    const body = await claimReplyFiles(runtime, party, paths)
    assert.equal(claims.at(-1), session)
    assert(body.includes('source.bin'))
    const { message } = db.insertPeerMailMessage({
      conversationId,
      peerFingerprint: source.pairing,
      environmentId: source.environmentId,
      remoteParty: `bot:${bot.id}`,
      message: { id, from: bot.name, to: party, subject: `已接收 ${bot.name}`, body }
    })
    assert(message)
    return () => {
      assert.equal(db.getMessageById(id)?.body, message.body)
      assert.equal(db.getMessageById(id)?.to_handle, party)
      assert.equal(db.getPeerMailMessage(id)?.conversation_id, conversationId)
      assert.deepEqual(readFileSync(paths[0]), bytes)
    }
  }
  try {
    const history = await delivered(writer)
    history()
    const before = readdirSync(store.rootDir).sort()
    const totals: number[] = []
    for (const midstream of [false, true]) {
      chunks.length = 0
      revokeAtFirstRead = midstream
      const messageId = generateId('msg')
      const conversationId = generateId('peerconv')
      const to = `bot:${writer.id}`
      const fileOffer = await makeOffer(messageId, to)
      const item = {
        kind: 'client_ask',
        messageId,
        conversationId,
        payload: JSON.stringify({
          to,
          subject: '请核对报告',
          senderLabel: '协作者',
          type: 'question',
          rootSession: 'source',
          fileOffer
        })
      }
      await importPairedServerItem(runtime, db, source, item)
      assert.equal(getPairedServerAsk(db, messageId)?.state, 'admit')
      assert.equal(getPairedServerAsk(db, messageId)?.bot_id, writer.id)
      if (!midstream) {
        await visibility('personal')
      }
      await admitPairedServerAsks(runtime, source.environmentId)
      assert.equal(writer.teamVisibility, 'personal')
      assert.deepEqual(chunks, midstream ? [192 * 1024] : [])
      totals.push(chunks.reduce((a, b) => a + b, 0))
      const noDelivery = () => {
        assert.equal(getPairedServerAsk(db, messageId), undefined)
        assert.equal(db.getMessageById(messageId), undefined)
        assert.equal(db.getBotRequest(messageId), undefined)
        assert.equal(db.getPeerMailMessage(messageId), undefined)
        const replies = db.listPendingFederationRelay(conversationId, 'to_home')
        assert.deepEqual(
          replies.map((reply) => reply.message_id),
          [`${messageId}_declined`]
        )
        assert.equal(JSON.parse(replies[0].payload).notice.requestId, messageId)
        assert.equal(claims.length, 1)
        assert.deepEqual(readdirSync(store.rootDir).sort(), before)
        assert.deepEqual(readAccess(), saved)
        history()
      }
      noDelivery()
      if (!midstream) {
        await visibility('team')
        await importPairedServerItem(runtime, db, source, item)
        await admitPairedServerAsks(runtime, source.environmentId)
        noDelivery()
        assert.deepEqual(chunks, [])
      }
    }
    revokeAtFirstRead = false
    chunks.length = 0
    const other = await delivered(review)
    other()
    assert.equal(claims.length, 2)
    assert.equal(
      chunks.reduce((a, b) => a + b, 0),
      bytes.length
    )
    assert.deepEqual(readAccess(), saved)
    history()
    return { before: totals[0], interrupted: totals[1], retained: claims.length }
  } finally {
    setAgentSessionAttachmentStore(null)
    db.close()
  }
}

void check(process.argv[2])
  .then((value) => process.stdout.write(JSON.stringify(value)))
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
