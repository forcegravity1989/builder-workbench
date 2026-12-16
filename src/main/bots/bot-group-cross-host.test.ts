import { randomUUID } from 'node:crypto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { botGroupRoomMailAddress } from '../../shared/bots/bot-group-room-mail'
import { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { createBotGroup, createBotGroupThread, updateBotGroup } from './bot-group-membership'
import { sendBotGroupMessage, readBotGroup } from './bot-group-delivery'
import { remoteRoomMailArrived } from './bot-group-remote-answers'
import { BotGroupRuntime } from './bot-group-runtime'
import { BotChangeNotices } from './bot-change-notices'
import { stopBotGroup } from './bot-group-stop'
import { BOT_GROUP_METHODS } from '../runtime/rpc/methods/bot-groups'

const peerMailMock = vi.hoisted(() => ({
  deliverPeerMail: vi.fn(),
  requirePeerMailServer: vi.fn(),
  peerMailPairing: vi.fn((server: { environmentId: string }) => `fp-${server.environmentId}`)
}))

vi.mock('../runtime/orchestration/federation/peer-mail/peer-mail-delivery', () => peerMailMock)

const REMOTE_A = {
  environmentId: 'env-a',
  botId: 'bot-a',
  chatSessionId: 'chat-a',
  name: 'Alpha',
  avatar: null,
  agent: 'claude' as const
}

const REMOTE_B = {
  environmentId: 'env-b',
  botId: 'bot-b',
  chatSessionId: 'chat-b',
  name: 'Beta',
  avatar: null,
  agent: 'codex' as const
}

function makeRuntime() {
  const db = new OrchestrationDb(':memory:')
  const servers = new Map([
    ['env-a', { environmentId: 'env-a', name: 'Host A' }],
    ['env-b', { environmentId: 'env-b', name: 'Host B' }]
  ])
  const runtime = {
    getOrchestrationDb: () => db,
    notifyBotGroupsChanged: vi.fn(),
    readMachineName: () => 'Local Desktop',
    resolveOrchestrationWorkerServer: vi.fn(async (envId: string) => {
      const server = servers.get(envId)
      if (!server) {
        throw new Error(`Unknown server ${envId}`)
      }
      return server
    }),
    ensureOrchestrationPeerMailRelay: vi.fn(),
    deleteFolderWorkspace: vi.fn(async () => {}),
    bots: {
      enabled: () => true,
      assertEnabled: () => {},
      list: () => [],
      createGroupHome: vi.fn(async (name: string) => ({
        folder: `group-${name.toLowerCase().replace(/\s+/g, '-')}`,
        folderWorkspaceId: `fw-${randomUUID()}`
      }))
    }
  } as unknown as OrcaRuntimeService
  return { db, runtime, groups: new BotGroupRuntime(runtime), servers }
}

function deliverAnswerMail(
  db: OrchestrationDb,
  groupId: string,
  environmentId: string,
  requestId: string,
  body: string
) {
  const address = botGroupRoomMailAddress(groupId)
  const conversation = db.openHomePeerMailConversation({
    environmentId,
    peerFingerprint: `fp-${environmentId}`,
    localParty: address,
    localPaneKey: null
  })
  db.insertPeerMailMessage({
    conversationId: conversation.conversation_id,
    remoteParty: `orca_session_id:${environmentId}`,
    message: {
      id: `msg_${requestId}`,
      from: `Bot on ${environmentId}`,
      to: address,
      subject: 'Reply',
      body,
      threadId: requestId,
      payload: JSON.stringify({ requestId, botAnswer: { answers: body } })
    }
  })
}

async function flushMicrotasks() {
  for (let i = 0; i < 12; i++) {
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
}

describe('cross-host bot groups without local bots', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    peerMailMock.requirePeerMailServer.mockImplementation(async (_rt, envId: string) => ({
      environmentId: envId,
      name: envId === 'env-a' ? 'Host A' : 'Host B'
    }))
    peerMailMock.deliverPeerMail.mockResolvedValue(undefined)
  })

  it('creates, routes messages across two paired hosts, collects replies, and threads/stops cleanly', async () => {
    const { db, groups } = makeRuntime()
    const group = await createBotGroup(groups, {
      name: 'Team Cross Host',
      botIds: [],
      remoteBots: [REMOTE_A, REMOTE_B]
    })

    expect(group.members).toEqual([])
    expect(group.remoteMembers).toHaveLength(2)
    expect(group.replyMode).toEqual({ kind: 'all' })

    const message = await sendBotGroupMessage(groups, {
      groupId: group.id,
      revision: group.revision,
      messageId: randomUUID(),
      text: 'Sync status from both hosts'
    })
    await flushMicrotasks()

    expect(message.turns).toEqual([])
    expect(message.remoteAsks).toHaveLength(2)
    expect(peerMailMock.deliverPeerMail).toHaveBeenCalledTimes(2)

    const askA = message.remoteAsks!.find((ask) => ask.environmentId === 'env-a')!
    const askB = message.remoteAsks!.find((ask) => ask.environmentId === 'env-b')!
    deliverAnswerMail(db, group.id, 'env-a', askA.requestId, 'Host A ready')
    deliverAnswerMail(db, group.id, 'env-b', askB.requestId, 'Host B ready')
    remoteRoomMailArrived(groups, group.id)

    const page = readBotGroup(groups, group.id)
    const replies = page.messages[0].remoteAsks!.map((ask) => ({
      env: ask.environmentId,
      reply: ask.reply
    }))
    expect(replies).toEqual([
      { env: 'env-a', reply: { kind: 'answer', text: 'Host A ready' } },
      { env: 'env-b', reply: { kind: 'answer', text: 'Host B ready' } }
    ])

    const { threadId } = await createBotGroupThread(groups, group.id)
    expect(threadId).toContain('bot-group-thread-')
    const stopResults = await stopBotGroup(groups, group.id)
    expect(stopResults).toEqual([])

    const updated = await updateBotGroup(groups, {
      groupId: group.id,
      revision: groups.store.get(group.id).revision,
      botIds: [],
      remoteBots: [REMOTE_A]
    })
    expect(updated.remoteMembers).toHaveLength(1)
  })

  it('gracefully degrades when one paired host is offline while delivering to the online host', async () => {
    const { db, groups } = makeRuntime()
    const group = await createBotGroup(groups, {
      name: 'Resilient Cross Host',
      botIds: [],
      remoteBots: [REMOTE_A, REMOTE_B]
    })

    peerMailMock.requirePeerMailServer.mockImplementation(async (_rt, envId: string) => {
      if (envId === 'env-b') {
        throw new Error('connect ECONNREFUSED 127.0.0.1:4199')
      }
      return { environmentId: envId, name: 'Host A' }
    })

    const message = await sendBotGroupMessage(groups, {
      groupId: group.id,
      revision: group.revision,
      messageId: randomUUID(),
      text: 'Check in please'
    })
    await flushMicrotasks()

    const askA = message.remoteAsks!.find((ask) => ask.environmentId === 'env-a')!
    deliverAnswerMail(db, group.id, 'env-a', askA.requestId, 'Host A online and responding')
    remoteRoomMailArrived(groups, group.id)

    const stored = readBotGroup(groups, group.id).messages[0]
    const resultA = stored.remoteAsks!.find((ask) => ask.environmentId === 'env-a')!
    const resultB = stored.remoteAsks!.find((ask) => ask.environmentId === 'env-b')!

    expect(resultA.state).toBe('sent')
    expect(resultA.reply).toEqual({ kind: 'answer', text: 'Host A online and responding' })
    expect(resultB.state).toBe('failed')
    expect(resultB.error).toContain('Host B')
  })

  it('emits groups change notices even when the local host has zero local bots', async () => {
    const emit = vi.fn()
    const notices = new BotChangeNotices({
      emit,
      hasBots: () => false,
      delayMs: 5
    })
    notices.changed({ kinds: ['groups'], groupIds: ['grp-cross'] })
    await flushMicrotasks()
    notices.dispose()
    expect(emit).toHaveBeenCalledWith({ kinds: ['groups'], groupIds: ['grp-cross'] })
  })

  it('allows paired-device callers to update remoteBots in-place but restricts delete to owner desktop', async () => {
    const { runtime, groups } = makeRuntime()
    const group = await createBotGroup(groups, {
      name: 'Owner Hosted',
      botIds: [],
      remoteBots: [REMOTE_A]
    })

    const deleteMethod = BOT_GROUP_METHODS.find((m) => m.name === 'bots.groups.delete')!
    await expect(
      deleteMethod.handler({ groupId: group.id }, {
        runtime,
        caller: { kind: 'paired-device' }
      } as never)
    ).rejects.toThrow(/Only the host computer/i)

    const updateMethod = BOT_GROUP_METHODS.find((m) => m.name === 'bots.groups.update')!
    const updated = (await updateMethod.handler(
      { groupId: group.id, revision: group.revision, botIds: [], remoteBots: [REMOTE_A, REMOTE_B] },
      { runtime, caller: { kind: 'paired-device' } } as never
    )) as { group: typeof group }
    expect(updated.group.id).toBe(group.id)
    expect(updated.group.remoteMembers).toHaveLength(2)
  })
})
