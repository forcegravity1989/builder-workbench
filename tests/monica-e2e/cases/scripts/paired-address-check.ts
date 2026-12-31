import { join } from 'node:path'
import { setImmediate as nextTurn, setTimeout as pause } from 'node:timers/promises'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { clientAskPullStarted } from '../../../../src/main/runtime/orchestration/federation/client-asks/client-ask-listeners'
import {
  deliverPeerMail,
  peerMailSender
} from '../../../../src/main/runtime/orchestration/federation/peer-mail/peer-mail-delivery'
import { PeerMailRelay } from '../../../../src/main/runtime/orchestration/federation/peer-mail/peer-mail-relay'
import type { FileReceipts } from '../../../../src/main/runtime/orchestration/federation/peer-mail/peer-file-receipts'
import { listPairedServerAsks } from '../../../../src/main/runtime/orchestration/db/federation/paired-server-asks-store'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { ORCHESTRATION_SEND_METHODS } from '../../../../src/main/runtime/rpc/methods/orchestration/messaging/send-methods'
import { ORCHESTRATION_REPLY_METHOD } from '../../../../src/main/runtime/rpc/methods/orchestration/messaging/reply-method'
import { structuredMailMessage } from '../../../../src/main/runtime/orchestration/mailbox/structured-mail/structured-mail-source'
import { readBotTurn } from '../../../../src/main/runtime/rpc/methods/orchestration/messaging/bot-turn-read'
import { delegatedTurn } from '../../../../src/main/runtime/rpc/methods/orchestration/messaging/team-bot-turn'
import { testOrcaSessionId } from '../../../../src/shared/agent-session/identity/orca-session-address-test-fixture'
import { AgentSessionAttachmentStore } from '../../../../src/main/native-chat/agent-session-attachments/agent-session-attachment-store'
import { agentSessionAttachmentStoreRoot } from '../../../../src/main/native-chat/agent-session-attachments/agent-session-attachment-references'
import { setAgentSessionAttachmentStore } from '../../../../src/main/native-chat/agent-session-attachments/agent-session-attachment-store-registry'
import { replyOverPeerMail } from '../../../../src/main/runtime/rpc/methods/orchestration/messaging/peer-mail-reply'
import {
  fileKey,
  OrchestrationDb,
  generateId,
  getPairedServerAsk,
  getPairedServerAccess,
  setPairedServerAccess,
  updateBot
} from './team-access-handlers'
import { pairedRuntime } from './paired-runtime'
async function run(root: string, phase: string) {
  const pair = pairedRuntime(phase)
  const {
    db,
    device,
    environmentId,
    session,
    address,
    record,
    devId,
    dev,
    chats,
    wakes,
    adapter,
    runtime,
    rpc,
    setOpening,
    noticeCount
  } = pair
  const mail = (to = 'bot:writer') => ({
    conversationId: generateId('peerconv'),
    messageId: generateId('msg'),
    to,
    senderLabel: '甲',
    subject: randomUUID(),
    type: 'question'
  })
  const deliver = (
    request: ReturnType<typeof mail> & { preparing?: boolean; attachments?: string[] }
  ) => rpc('orchestration.peerMailDeliver', request)
  const check = (request: ReturnType<typeof mail>) => {
    const row = db.getMessageById(request.messageId)
    assert(row)
    assert.equal(row.to_handle, address)
    assert.equal(row.subject, request.subject)
    assert.equal(db.getBotRequest(row.id)?.to_bot_id, pair.target.id)
    assert.equal(db.getPeerMailMessage(row.id)?.conversation_id, request.conversationId)
    return row
  }
  const absent = (request: ReturnType<typeof mail>) => {
    assert.equal(db.getMessageById(request.messageId), undefined)
    assert.equal(db.getBotRequest(request.messageId), undefined)
    assert.equal(db.getPeerMailMessage(request.messageId), undefined)
  }
  try {
    if (phase === 'once') {
      const first = { ...mail(), chat: session }
      const decide = (id: string, decision: string, owner = true) =>
        rpc('pairedServerAsks.decide', { messageId: id, decision }, owner)
      const wait = async (request: typeof first) => {
        assert.partialDeepStrictEqual(await deliver(request), {
          ok: true,
          result: { warnings: [{ code: 'recipient_delivery_held' }] }
        })
        assert.equal(getPairedServerAsk(db, request.messageId)?.state, 'card')
        absent(request)
      }
      await wait(first)
      assert.partialDeepStrictEqual(await decide(first.messageId, 'once', false), {
        ok: false,
        error: { code: 'approval_requires_person' }
      })
      assert.equal(getPairedServerAsk(db, first.messageId)?.state, 'card')
      absent(first)
      assert.deepEqual(wakes, [])
      assert.partialDeepStrictEqual(await decide(first.messageId, 'once'), {
        ok: true,
        result: { decided: true }
      })
      await nextTurn()
      const original = check(first)
      assert.deepEqual(wakes, [address])
      const route = db.getPeerMailMessage(original.id)
      assert(route)
      await replyOverPeerMail({
        runtime,
        original,
        route,
        params: { body: '已校对' },
        orchestrationCaller: undefined,
        orchestrationMutation: undefined,
        recordMutationReceipt: undefined
      })
      const replies = () =>
        db
          .listPendingFederationRelay(first.conversationId, 'to_home')
          .map((row) => JSON.parse(row.payload))
      assert.partialDeepStrictEqual(replies(), [{ replyTo: first.messageId, body: '已校对' }])
      const second = { ...mail(), chat: session, conversationId: first.conversationId }
      await wait(second)
      assert.partialDeepStrictEqual(await decide(second.messageId, 'not_now'), {
        ok: true,
        result: { decided: true }
      })
      assert.equal(getPairedServerAsk(db, second.messageId), undefined)
      assert.equal(getPairedServerAccess(db, environmentId), null)
      absent(second)
      assert.deepEqual(wakes, [address])
      assert.equal(replies().length, 2)
      assert(
        replies().some(
          (row) => row.replyTo === second.messageId && row.notice?.requestId === second.messageId
        )
      )
      return { wakes: wakes.length, replies: replies().length }
    }
    setPairedServerAccess(db, { serverKey: environmentId, environmentId, state: 'allowed' })
    if (phase === 'original') {
      const senderDb = new OrchestrationDb(':memory:')
      try {
        const personal = { ...dev, teamVisibility: 'personal' as const }
        const from = `orca_session_id:${devId}`
        const server = { environmentId: 'sender-peer', peerFingerprint: 'pairing', name: '乙' }
        const origin = {
          ...adapter,
          getOrchestrationDb: () => senderDb,
          getExistingOrchestrationDbForReceipts: () => senderDb,
          bots: { ...adapter.bots, list: () => [personal] },
          readMachineName: () => '甲',
          orchestrationSenderNames: {
            sender: () => ({ name: personal.name, party: { orcaSessionId: devId } })
          },
          resolveOrchestrationWorkerServer: async () => server,
          callOrchestrationWorkerServer: async (
            env: string,
            method: string,
            params: Record<string, unknown>
          ) => {
            assert.equal(env, server.environmentId)
            assert(['orchestration.peerMailDeliver', 'orchestration.peerMailPull'].includes(method))
            const response = await rpc(method, params)
            if (!response.ok) {
              throw new Error(response.error.message)
            }
            return response.result
          }
        }
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the peer is a separate offline database with only two RPC methods in its local transport.
        const sender = origin as unknown as typeof runtime
        const home = senderDb.openHomePeerMailConversation({
          environmentId: server.environmentId,
          peerFingerprint: server.peerFingerprint,
          localParty: from,
          localPaneKey: null
        })
        const conversationId = home.conversation_id
        const senderInfo = peerMailSender(sender, from)
        assert.equal(senderInfo.bot?.id, personal.id)
        const id = generateId('msg')
        assert.deepEqual(
          await deliverPeerMail(sender, server, home, {
            id,
            to: 'bot:writer',
            chat: session,
            senderLabel: from,
            sender: senderInfo,
            type: 'question',
            subject: '请发报告'
          }),
          []
        )
        const received = db.getMessageById(id)
        assert(received && received.to_handle === address)
        assert.equal(db.getPeerMailMessage(id)?.conversation_id, conversationId)
        assert(
          clientAskPullStarted(
            runtime,
            { deviceId: device, fingerprint: server.peerFingerprint, full: () => false },
            { installationId: 'sender', session: 'test', name: '甲', acceptsFiles: true }
          )
        )
        const file = join(root, 'original.txt')
        const bytes = Buffer.from(randomUUID())
        writeFileSync(file, bytes, { flag: 'wx' })
        const queue = () => db.listPendingFederationRelay(conversationId, 'to_home')
        const caller = {
          address,
          sessionId: testOrcaSessionId(session),
          orcaSessionId: testOrcaSessionId(session),
          workspaceId: record.location.workspaceId,
          paneKey: null,
          terminalHandle: null
        }
        const params = ORCHESTRATION_REPLY_METHOD.params.parse({
          id,
          body: '报告已生成',
          files: [file]
        })
        const held = await ORCHESTRATION_REPLY_METHOD.handler(params, {
          runtime,
          orchestrationCaller: caller
        })
        assert.match(JSON.stringify(held), /recipient_delivery_held/)
        assert.deepEqual(queue(), [])
        const cards = listPairedServerAsks(db, { state: 'card' })
        assert.equal(cards.length, 1)
        assert.equal(cards[0].bot_id, pair.target.id)
        assert.equal(cards[0].server_key, fileKey(environmentId))
        assert.match(cards[0].payload, /original\.txt/)
        assert.partialDeepStrictEqual(
          await rpc(
            'pairedServerAsks.decide',
            { messageId: cards[0].message_id, decision: 'once' },
            true
          ),
          { ok: true, result: { decided: true } }
        )
        const until = Date.now() + 5000
        while (queue().length === 0 && Date.now() < until) {
          await pause(20)
        }
        assert.equal(queue().length, 1)
        const [row] = queue()
        assert.equal(JSON.parse(row.payload).replyTo, id)
        const claims: string[] = []
        const store = new AgentSessionAttachmentStore(agentSessionAttachmentStoreRoot(root), {
          hasSession: (s) => s === devId
        })
        setAgentSessionAttachmentStore(store, async (s) => {
          claims.push(s)
        })
        const relay = new PeerMailRelay(sender, () => null)
        const receipts: FileReceipts = new Map()
        const item = {
          conversationId,
          messageId: row.message_id,
          sequence: row.sequence,
          payload: row.payload
        }
        const result = await relay['importItem'](senderDb, server.environmentId, item, receipts)
        assert.equal(result?.to, from)
        assert.deepEqual(receipts.get(conversationId), [
          { messageId: row.message_id, received: true }
        ])
        assert.deepEqual(claims, [devId])
        const inbox = senderDb.getAllMessagesForHandle(from)
        assert.equal(inbox.length, 1)
        assert.equal(inbox[0].reply_to, id)
        assert.match(inbox[0].body, /报告已生成/)
        const files = readdirSync(store.rootDir, { recursive: true, encoding: 'utf8' }).filter(
          (f) => f.endsWith('original.txt')
        )
        assert.equal(files.length, 1)
        assert.deepEqual(readFileSync(join(store.rootDir, files[0])), bytes)
        assert.match(inbox[0].body, /original\.txt/)
        return { inbox: inbox.length, claims: claims.length }
      } finally {
        senderDb.close()
      }
    }
    if (phase === 'run') {
      const caller = (id: string) => ({
        address: `orca_session_id:${id}`,
        sessionId: testOrcaSessionId(id),
        orcaSessionId: testOrcaSessionId(id),
        workspaceId: chats.find((c) => c.sessionId === id)!.location.workspaceId,
        paneKey: null,
        terminalHandle: null
      })
      const from = caller(devId)
      const run = db.createRun({
        objective: '核对',
        coordinatorHandle: null,
        coordinatorPaneKey: null,
        coordinatorOrcaSessionId: testOrcaSessionId(session)
      })
      const to = `run:${run.id}`
      const delegate = async () => {
        const ask = { ...mail('bot:dev'), chat: devId }
        assert.partialDeepStrictEqual(await deliver(ask), {
          ok: true,
          result: { message: { id: ask.messageId } }
        })
        const message = db.getMessageById(ask.messageId)
        assert(message && message.to_handle === from.address)
        setOpening(
          structuredMailMessage({
            db,
            mailboxHandle: from.address,
            dispatchId: null,
            message,
            cliCommand: 'orca',
            senderSnapshot: () => ({ name: null, agent: null }),
            followUp: undefined
          }).body
        )
        const { turn } = await readBotTurn(runtime, db, devId)
        assert.deepEqual(turn.requestIds, [ask.messageId])
        assert(delegatedTurn(db, turn.requestIds))
        assert.equal(db.getRun(run.id)?.coordinator_orca_session_id, session)
      }
      const method = ORCHESTRATION_SEND_METHODS.find((m) => m.name === 'orchestration.send')!
      const askRun = async (subject: string) =>
        method.handler(method.params.parse({ from: from.address, to, subject, type: 'question' }), {
          runtime,
          orchestrationCaller: from
        })
      await delegate()
      const subject = randomUUID()
      await askRun(subject)
      const [question] = db.getAllMessagesForHandle(to)
      assert.equal(question.subject, subject)
      assert.equal(db.getBotRequest(question.id)?.to_bot_id, pair.target.id)
      await ORCHESTRATION_REPLY_METHOD.handler(
        ORCHESTRATION_REPLY_METHOD.params.parse({ id: question.id, body: '校对完成' }),
        { runtime, orchestrationCaller: caller(session) }
      )
      assert(
        db
          .getAllMessagesForHandle(from.address)
          .some((m) => m.reply_to === question.id && m.body === '校对完成')
      )
      await updateBot(
        { botId: pair.target.id, updates: { teamVisibility: 'personal' } },
        { runtime, caller: { kind: 'desktop' } }
      )
      assert.equal(pair.target.teamVisibility, 'personal')
      await delegate()
      const before = wakes.length
      const beforeRows = db.db
        .prepare('SELECT id, to_handle, subject FROM messages ORDER BY id')
        .all()
      const blocked = randomUUID()
      await assert.rejects(askRun(blocked), { code: 'bot_not_found' })
      assert.equal(wakes.length, before)
      assert.deepEqual(
        db.getAllMessagesForHandle(to).map((m) => m.id),
        [question.id]
      )
      assert.deepEqual(
        db.db.prepare('SELECT id, to_handle, subject FROM messages ORDER BY id').all(),
        beforeRows
      )
      return { questions: db.getAllMessagesForHandle(to).length }
    }
    assert.equal(phase, 'addresses')
    const chat = { ...mail(), chat: `chat:${session}` }
    const direct = mail(address)
    const item = { ...mail(), item: '7' }
    const claims: string[] = []
    const store = new AgentSessionAttachmentStore(agentSessionAttachmentStoreRoot(root), {
      hasSession: (id) => id === session
    })
    setAgentSessionAttachmentStore(store, async (id) => {
      claims.push(id)
    })
    for (const request of [chat, direct]) {
      assert.partialDeepStrictEqual(await deliver(request), {
        ok: true,
        result: { message: { id: request.messageId } }
      })
      check(request)
    }
    const prepare = (request: typeof item) => deliver({ ...request, preparing: true })
    assert.partialDeepStrictEqual(await prepare(item), { ok: true, result: { chatId: session } })
    const bytes = Buffer.from(`before-${randomUUID()}`)
    const callerKey = device
    const { uploadId } = await store.startUpload({
      callerKey,
      sessionId: session,
      name: 'proof.txt',
      byteLength: bytes.length
    })
    await store.appendBytes({ callerKey, uploadId }, 0, bytes)
    const file = await store.commitUpload({ callerKey, uploadId })
    assert.partialDeepStrictEqual(await deliver({ ...item, attachments: [file.path] }), {
      ok: true,
      result: { message: { id: item.messageId } }
    })
    const row = check(item)
    assert(row.body?.includes('proof.txt'))
    assert.equal(JSON.parse(db.getBotRequest(row.id)!.record).item, 'item-7')
    assert.deepEqual(claims, [session])
    assert.deepEqual(wakes, [address, address, address])
    await updateBot(
      { botId: pair.target.id, updates: { teamVisibility: 'personal' } },
      { runtime, caller: { kind: 'desktop' } }
    )
    assert.equal(pair.target.teamVisibility, 'personal')
    const baseline = noticeCount()
    const beforeRows = db.db
      .prepare('SELECT id, to_handle, subject FROM messages ORDER BY id')
      .all()
    const again = { ...mail(), item: '7' }
    for (const request of [
      { ...mail(), chat: chat.chat },
      mail(address),
      { ...again, preparing: true }
    ]) {
      const result = await deliver(request)
      assert.equal(result.ok, false)
      if ('preparing' in request) {
        assert.match(result.error.message, /请指定可接收附件的 Bot/)
      } else if ('chat' in request) {
        assert.match(result.error.message, /bot:研发/)
      } else {
        assert.match(result.error.message, /请指定可接收任务的 Bot/)
      }
      assert(!JSON.stringify(result).includes(pair.target.name))
      absent(request)
      assert.equal(getPairedServerAsk(db, request.messageId), undefined)
      assert.equal(db.getPeerMailConversation(request.conversationId), undefined)
      assert.deepEqual(db.listPendingFederationRelay(request.conversationId, 'to_home'), [])
    }
    assert.deepEqual(
      db.db.prepare('SELECT id, to_handle, subject FROM messages ORDER BY id').all(),
      beforeRows
    )
    assert.equal(noticeCount(), baseline)
    assert.deepEqual(wakes, [address, address, address])
    assert.deepEqual(claims, [session])
    for (const request of [chat, direct, item]) {
      check(request)
    }
    assert.deepEqual(readFileSync(file.path), bytes)
    return { wakes: wakes.length, claims: claims.length }
  } finally {
    db.close()
  }
}
void run(process.argv[2], process.argv[3])
  .then((r) => process.stdout.write(JSON.stringify(r)))
  .catch((e) => {
    console.error(e)
    process.exitCode = 1
  })
