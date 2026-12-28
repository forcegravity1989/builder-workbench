import { randomUUID } from 'node:crypto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { botGroupRoomMailAddress } from '../../shared/bots/bot-group-room-mail'
import { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { createBotGroup, updateBotGroup } from './bot-group-membership'
import { sendBotGroupMessage, readBotGroup } from './bot-group-delivery'
import { remoteRoomMailArrived } from './bot-group-remote-answers'
import { BotGroupRuntime } from './bot-group-runtime'
import { BOT_GROUP_METHODS } from '../runtime/rpc/methods/bot-groups'

const peerMailMock = vi.hoisted(() => ({
  deliverPeerMail: vi.fn(),
  requirePeerMailServer: vi.fn(),
  peerMailPairing: vi.fn((server: { environmentId: string }) => `fp-${server.environmentId}`)
}))

vi.mock('../runtime/orchestration/federation/peer-mail/peer-mail-delivery', () => peerMailMock)
vi.mock('./bot-chat-session', () => ({
  startBotSession: vi.fn(async () => 'sess-local-1'),
  requireStructuredHost: vi.fn(() => ({
    send: vi.fn(async () => ({})),
    renameSession: vi.fn(async () => {}),
    readSessionState: vi.fn(async () => null)
  }))
}))

const LOCAL_BOT = {
  id: 'local-bot-1',
  name: 'Alpha-Bot1',
  hostId: 'local' as const,
  folder: 'alpha-bot-1',
  folderWorkspaceId: 'fw-alpha-1',
  agent: 'claude' as const,
  avatar: null,
  paused: false,
  notifications: { needsPermission: false, taskComplete: false, couldNotFinish: false },
  members: [],
  slack: null,
  linear: null,
  github: null,
  chatSessionId: 'chat-local-1',
  createdAt: 1,
  updatedAt: 1
}

const REMOTE_B1 = {
  environmentId: 'env-b',
  botId: 'bot-b1',
  chatSessionId: 'chat-b1',
  name: 'Beta-Bot3',
  avatar: null,
  agent: 'claude' as const
}

const REMOTE_B2 = {
  environmentId: 'env-b',
  botId: 'bot-b2',
  chatSessionId: 'chat-b2',
  name: 'Beta-Bot5',
  avatar: null,
  agent: 'codex' as const
}

const REMOTE_C = {
  environmentId: 'env-c',
  botId: 'bot-c',
  chatSessionId: 'chat-c',
  name: 'Charlie-Bot1',
  avatar: null,
  agent: 'codex' as const
}

function makeRuntime() {
  const db = new OrchestrationDb(':memory:')
  const servers = new Map([
    ['env-b', { environmentId: 'env-b', name: 'Host-Beta' }],
    ['env-c', { environmentId: 'env-c', name: 'Host-Charlie' }]
  ])
  const runtime = {
    getOrchestrationDb: () => db,
    notifyBotGroupsChanged: vi.fn(),
    readMachineName: () => 'Host-Alpha',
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
      list: () => [LOCAL_BOT],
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

describe('cross-host bot groups in-place update and owner-only delete', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    peerMailMock.requirePeerMailServer.mockImplementation(async (_rt, envId: string) => ({
      environmentId: envId,
      name: envId === 'env-b' ? 'Host-Beta' : 'Host-Charlie'
    }))
    peerMailMock.deliverPeerMail.mockResolvedValue(undefined)
  })

  it('delivers peer-mail to remote bots, collects replies, and updates members in-place', async () => {
    const { db, groups } = makeRuntime()
    const group = await createBotGroup(groups, {
      name: 'Team Cross Host',
      botIds: [LOCAL_BOT.id],
      remoteBots: [REMOTE_B1, REMOTE_C]
    })

    expect(group.members).toHaveLength(1)
    expect(group.remoteMembers).toHaveLength(2)

    const message = await sendBotGroupMessage(groups, {
      groupId: group.id,
      revision: group.revision,
      messageId: randomUUID(),
      text: '@Beta-Bot3 @Charlie-Bot1 Sync status from paired hosts'
    })
    await flushMicrotasks()

    expect(message.remoteAsks).toHaveLength(2)
    expect(peerMailMock.deliverPeerMail).toHaveBeenCalledTimes(2)

    const askB = message.remoteAsks!.find((ask) => ask.environmentId === 'env-b')!
    const askC = message.remoteAsks!.find((ask) => ask.environmentId === 'env-c')!
    deliverAnswerMail(db, group.id, 'env-b', askB.requestId, 'Host-Beta ready')
    deliverAnswerMail(db, group.id, 'env-c', askC.requestId, 'Host-Charlie ready')
    remoteRoomMailArrived(groups, group.id)

    const page = readBotGroup(groups, group.id)
    expect(
      page.messages[0].remoteAsks!.map((ask) => ({ env: ask.environmentId, reply: ask.reply }))
    ).toEqual([
      { env: 'env-b', reply: { kind: 'answer', text: 'Host-Beta ready' } },
      { env: 'env-c', reply: { kind: 'answer', text: 'Host-Charlie ready' } }
    ])

    const updated = await updateBotGroup(groups, {
      groupId: group.id,
      revision: groups.store.get(group.id).revision,
      botIds: [LOCAL_BOT.id],
      remoteBots: [REMOTE_B1, REMOTE_B2]
    })
    expect(updated.id).toBe(group.id)
    expect(updated.remoteMembers).toHaveLength(2)
    expect(readBotGroup(groups, group.id).messages).toHaveLength(1)
  })

  it('gracefully degrades when one paired host is offline while delivering to the online host', async () => {
    const { db, groups } = makeRuntime()
    const group = await createBotGroup(groups, {
      name: 'Resilient Cross Host',
      botIds: [LOCAL_BOT.id],
      remoteBots: [REMOTE_B1, REMOTE_C]
    })

    peerMailMock.requirePeerMailServer.mockImplementation(async (_rt, envId: string) => {
      if (envId === 'env-c') {
        throw new Error('connect ECONNREFUSED 127.0.0.1:4199')
      }
      return { environmentId: envId, name: 'Host-Beta' }
    })

    const message = await sendBotGroupMessage(groups, {
      groupId: group.id,
      revision: group.revision,
      messageId: randomUUID(),
      text: '@Beta-Bot3 @Charlie-Bot1 Check in please'
    })
    await flushMicrotasks()

    const askB = message.remoteAsks!.find((ask) => ask.environmentId === 'env-b')!
    deliverAnswerMail(db, group.id, 'env-b', askB.requestId, 'Host-Beta online')
    remoteRoomMailArrived(groups, group.id)

    const stored = readBotGroup(groups, group.id).messages[0]
    const resultB = stored.remoteAsks!.find((ask) => ask.environmentId === 'env-b')!
    const resultC = stored.remoteAsks!.find((ask) => ask.environmentId === 'env-c')!

    expect(resultB.state).toBe('sent')
    expect(resultB.reply).toEqual({ kind: 'answer', text: 'Host-Beta online' })
    expect(resultC.state).toBe('failed')
    expect(resultC.error).toContain('Host-Charlie')
  })

  it('allows paired-device callers to update remoteBots in-place but restricts delete to owner desktop', async () => {
    const { runtime, groups } = makeRuntime()
    const group = await createBotGroup(groups, {
      name: 'Owner Hosted',
      botIds: [LOCAL_BOT.id],
      remoteBots: [REMOTE_B1]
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
      {
        groupId: group.id,
        revision: group.revision,
        botIds: [LOCAL_BOT.id],
        remoteBots: [REMOTE_B1, REMOTE_B2]
      },
      { runtime, caller: { kind: 'paired-device' } } as never
    )) as { group: typeof group }
    expect(updated.group.id).toBe(group.id)
    expect(updated.group.remoteMembers).toHaveLength(2)

    await expect(
      deleteMethod.handler({ groupId: group.id }, {
        runtime,
        caller: { kind: 'desktop' }
      } as never)
    ).resolves.toEqual({ deleted: true })
  })
})
