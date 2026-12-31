import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'

import { writeFileSync } from 'node:fs'
import path from 'node:path'
import { setImmediate as nextTurn } from 'node:timers/promises'
import { folderWorkspaceKey } from '../../../../src/shared/workspace/identity/workspace-scope'
import { makeTestBot } from '../../../../src/shared/bots/bot.test-fixture'
import { createDriverDeps } from '../../../../src/main/bots/welink-gateway/welink-bot-driver.test-support'
import { WelinkDelivery } from '../../../../src/main/bots/welink-gateway/welink-delivery'
import { startWelinkGatewayService } from '../../../../src/main/bots/welink-gateway/welink-gateway-lifecycle'
import { setStructuredAgentSessionHost } from '../../../../src/main/native-chat/agent-session-wire/host/structured-agent-session-registry'
import { listPairedServerAsks } from '../../../../src/main/runtime/orchestration/db/federation/paired-server-asks-store'
import {
  clientAskPullStarted,
  clientAskPullEnded,
  listeningClients
} from '../../../../src/main/runtime/orchestration/federation/client-asks/client-ask-listeners'
import { settleRemovedPairedClient } from '../../../../src/main/runtime/orchestration/federation/client-asks/client-ask-queue'
import { decidePairedServerAsk } from '../../../../src/main/runtime/orchestration/federation/paired-server-asks/paired-server-ask-decisions'
import { downloadChunk } from '../../../../src/main/runtime/orchestration/federation/paired-server-asks/peer-file-transfer'
import { replyOverPeerMail } from '../../../../src/main/runtime/rpc/methods/orchestration/messaging/peer-mail-reply'
import {
  OrchestrationDb,
  deliverPeerMailToBot,
  fileKey,
  generateId,
  getPairedServerAccess,
  getPairedServerAsk,
  incomingId,
  setPairedServerAccess
} from './team-access-handlers'

// Each invocation owns its host registry, offline gateway and database. Only the
// protocol records survive when the listener and Node process are replaced.
async function run(dir: string, phase: string) {
  const db = new OrchestrationDb(path.join(dir, 'visitor.sqlite'))
  const deviceId = 'desk'
  const fingerprint = 'first'
  const name = '来访机'
  const environmentId = incomingId(deviceId)
  const access = (serverKey: string, state: 'allowed' | 'dismissed') =>
    setPairedServerAccess(db, { serverKey, environmentId, state })
  const keys = [environmentId, fileKey(environmentId)]
  const bots = ['writer', 'review'].map((id) =>
    makeTestBot({ id, name: id, folderWorkspaceId: id, teamVisibility: 'team' })
  )
  const host = {
    getOrchestrationDb: () => db,
    getExistingOrchestrationDbForReceipts: () => db,
    bots: { list: () => bots, enabled: () => true },
    readPairedDeviceName: (id: string) => (id === deviceId || id === 'new-desk' ? name : null),
    readMachineName: () => '测试主机',
    notifyBotsChanged: () => {},
    orchestrationSenderNames: { sender: () => ({ name: 'writer', party: { orcaSessionId: null } }) }
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: isolated directory and pairing identity, with real orchestration storage.
  const runtime = host as unknown as Parameters<typeof deliverPeerMailToBot>[0]
  const cards = () => listPairedServerAsks(db, { state: 'card' })
  const pull = (session: string, id = deviceId, key = fingerprint) => {
    const current = clientAskPullStarted(
      runtime,
      { deviceId: id, fingerprint: key, full: () => false },
      { installationId: 'visitor', session, name, acceptsFiles: true }
    )
    assert(current)
    assert.deepEqual(
      listeningClients(runtime, 'visitor').map((c) => c.session),
      [session]
    )
    return current
  }
  const request = (bot: string, conversationId = generateId('peerconv')) => ({
    conversationId,
    messageId: generateId('msg'),
    to: `bot:${bot}`,
    senderLabel: name,
    subject: `核对 ${bot}`,
    type: 'question' as const
  })
  const send = (mail: ReturnType<typeof request>, id = deviceId, key = fingerprint) =>
    deliverPeerMailToBot(runtime, mail, key, undefined, null, undefined, id)
  try {
    const listener = pull(phase)
    if (phase === 'files') {
      const frames: unknown[] = []
      const deps = createDriverDeps(path.join(dir, 'offline'), frames, [])
      const chat = {
        toolSessionId: 'owner-chat',
        welinkSessionId: 'private',
        privateAccount: 'owner',
        groupId: null,
        chatReceived: true,
        parallel: false,
        modeEpoch: 0,
        serialSessionId: 'private-thread',
        senderSessions: {},
        createdAt: 1,
        lastUsedAt: 1
      }
      deps.conversations.put(chat)
      deps.conversations.put({
        ...chat,
        toolSessionId: 'group-chat',
        welinkSessionId: 'team',
        groupId: 'team',
        privateAccount: undefined,
        serialSessionId: 'team-thread'
      })
      const delivery = new WelinkDelivery(deps, new AbortController().signal)
      let owner = Promise.resolve('owner')
      let queries = 0
      const notices: Promise<string | null>[] = []
      const gateway = {
        start: async () => {},
        statusFor: () => ({ state: 'open' }),
        currentOwner: () => {
          queries++
          return owner
        },
        notifyOwner: (bot: string, id: string, text: string) => {
          assert.equal(bot, 'writer')
          const result = delivery.push(null, text, undefined, id)
          notices.push(result)
          return result
        }
      }
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the child has no real gateway or account. Only the fixture's private and group conversations exist.
      const isolated = gateway as unknown as ReturnType<
        Parameters<typeof startWelinkGatewayService>[0]
      >
      startWelinkGatewayService(() => isolated)
      const ownerFrame = z.object({ toolSessionId: z.literal('owner-chat') })
      const observe = async (text: string) => {
        await nextTurn()
        assert.equal(notices.length, 1)
        assert.equal(await notices.shift(), null)
        assert.match(JSON.stringify(frames), new RegExp(text))
        assert(frames.length > 0)
        for (const frame of frames) {
          ownerFrame.parse(frame)
        }
        frames.length = 0
      }
      const first = request('writer')
      assert.equal(await send(first), 'waiting')
      assert.equal(getPairedServerAsk(db, first.messageId)?.state, 'card')
      await observe('接受来自「来访机」的 Bot 任务')
      const deny = (id: string) => decidePairedServerAsk(runtime, id, 'not_now')
      assert.equal(await deny(first.messageId), true)
      let release!: (id: string) => void
      owner = new Promise((resolve) => {
        release = resolve
      })
      const late = request('writer')
      assert.equal(await send(late), 'waiting')
      await nextTurn()
      assert.equal(queries, 2)
      assert.equal(await deny(late.messageId), true)
      release('owner')
      await nextTurn()
      assert.equal(notices.length, 0)
      assert.deepEqual(frames, [])
      assert.deepEqual(cards(), [])
      access(environmentId, 'allowed')
      const session = randomUUID()
      const sessionHost = {
        deps: {
          store: {
            getConversation: (id: string) =>
              id === session
                ? { location: { workspaceId: folderWorkspaceKey('writer') } }
                : undefined
          }
        }
      }
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: supply only the conversation lookup used by botOfSession, in this process only.
      const isolatedHost = sessionHost as unknown as Parameters<
        typeof setStructuredAgentSessionHost
      >[0]
      setStructuredAgentSessionHost(isolatedHost)
      const file = path.join(dir, 'report.bin')
      const bytes = Buffer.alloc(204801, 57)
      writeFileSync(file, bytes, { flag: 'wx' })
      const conversationId = generateId('peerconv')
      const original = db.insertPeerMailMessage({
        conversationId,
        peerFingerprint: fingerprint,
        remoteParty: 'remote-review',
        message: {
          id: generateId('msg'),
          subject: 'Report',
          from: '校对',
          to: `orca_session_id:${session}`
        }
      }).message
      assert(original)
      const route = db.getPeerMailMessage(original.id)
      assert(route)
      const receipts: unknown[] = []
      const reply = () =>
        replyOverPeerMail({
          runtime,
          original,
          route,
          params: { body: 'Report ready', files: [file] },
          orchestrationCaller: undefined,
          orchestrationMutation: undefined,
          recordMutationReceipt: (value) => receipts.push(value)
        })
      const pending = () => db.listPendingFederationRelay(conversationId, 'to_home')
      const held = await reply()
      assert.match(JSON.stringify(held), /recipient_delivery_held/)
      assert.equal(cards().length, 1)
      const card = cards()[0]
      assert.equal(card.server_key, fileKey(environmentId))
      assert.equal(card.bot_id, 'writer')
      assert.match(card.payload, /report\.bin/)
      await observe('向「来访机」发送文件')
      assert.deepEqual(pending(), [])
      assert.equal(await deny(card.message_id), true)
      assert.match(JSON.stringify(receipts.at(-1)), /files_not_sent/)
      assert.equal(getPairedServerAccess(db, environmentId)?.state, 'allowed')
      assert.equal(getPairedServerAccess(db, fileKey(environmentId)), null)
      assert.deepEqual(pending(), [])
      assert.equal(await deny(card.message_id), false)
      access(fileKey(environmentId), 'allowed')
      const approved = await reply()
      assert.match(JSON.stringify(approved), /"fileDelivery":"pending"/)
      assert.deepEqual(cards(), [])
      const rows = pending()
      assert.equal(rows.length, 1)
      const payload = JSON.parse(rows[0].payload)
      assert.equal(payload.replyTo, original.id)
      assert.equal(payload.fileOffer.files.length, 1)
      const requestChunk = {
        messageId: rows[0].message_id,
        token: payload.fileOffer.token,
        index: 0,
        offset: 0
      }
      const read = (offset: number) =>
        Buffer.from(
          downloadChunk(runtime, fingerprint, deviceId, { ...requestChunk, offset }),
          'base64'
        )
      const head = read(0)
      assert(head.length > 0 && head.length < bytes.length)
      assert.deepEqual(Buffer.concat([head, read(head.length)]), bytes)
      assert.throws(() => read(0))
      assert.equal(notices.length, 0)
      return 'files'
    }

    if (phase === 'before') {
      access(environmentId, 'dismissed')
      access(fileKey(environmentId), 'allowed')
      const pending = bots.map((bot) => request(bot.id))
      for (const mail of pending) {
        assert.equal(await send(mail), 'waiting')
      }
      assert.equal(cards().length, 2)
      clientAskPullEnded(runtime, listener, 'caller_gone')
      assert.deepEqual(listeningClients(runtime, 'visitor'), [])
      return pending
    }
    const old: ReturnType<typeof request>[] = JSON.parse(process.argv[4])
    assert.equal(old.length, 2)
    for (const [index, mail] of old.entries()) {
      const row = getPairedServerAsk(db, mail.messageId)
      assert(row)
      assert.equal(row.bot_id, bots[index].id)
      assert.equal(row?.conversation_id, mail.conversationId)
      assert.equal(row?.state, 'card')
      assert.equal(row?.environment_id, environmentId)
      assert.equal(JSON.parse(row.payload).subject, mail.subject)
      assert.equal(await send(mail), 'waiting')
      assert.equal(db.getMessageById(mail.messageId), undefined)
      assert.equal(db.getBotRequest(mail.messageId), undefined)
    }
    assert.equal(cards().length, 2)
    assert.deepEqual(
      keys.map((key) => getPairedServerAccess(db, key)),
      [
        { environmentId, state: 'dismissed' },
        { environmentId, state: 'allowed' }
      ]
    )
    settleRemovedPairedClient(runtime, { deviceId, name })
    assert.deepEqual(listeningClients(runtime, 'visitor'), [])
    assert.deepEqual(
      keys.map((key) => getPairedServerAccess(db, key)),
      [null, null]
    )
    assert.deepEqual(cards(), [])
    pull('new', 'new-desk', 'second')
    for (const mail of old) {
      const retry = request('writer', mail.conversationId)
      for (const attempt of [mail, retry]) {
        await assert.rejects(send(attempt, 'new-desk', 'second'), /belongs to another server/)
        assert.equal(getPairedServerAsk(db, attempt.messageId), undefined)
        assert.equal(db.getMessageById(attempt.messageId), undefined)
        assert.equal(db.getBotRequest(attempt.messageId), undefined)
      }
    }
    const fresh = request('writer')
    assert.equal(await send(fresh, 'new-desk', 'second'), 'waiting')
    assert.deepEqual(
      cards().map((c) => [c.message_id, c.environment_id]),
      [[fresh.messageId, incomingId('new-desk')]]
    )
    return 'reconnected'
  } finally {
    db.close()
  }
}

void run(process.argv[2], process.argv[3])
  .then((result) => process.stdout.write(JSON.stringify(result)))
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
