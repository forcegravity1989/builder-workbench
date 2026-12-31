import { BOT_HANDLERS } from '../../../../src/cli/bots/bot'
import { randomUUID } from 'node:crypto'
import { runtimeBotGroups } from '../../../../src/main/bots/bot-group-runtime'
import { OrchestrationDb } from '../../../../src/main/runtime/orchestration/db/orchestration-db'
import { agentSessionConversationView } from '../../../../src/shared/agent-session/lifecycle/leases/agent-session-conversation-view'
import {
  agentSessionRecordFixture,
  agentSessionLeaseFixture
} from '../../../../src/shared/agent-session/lifecycle/records/agent-session-record.test-fixture'
import { makeTestBot } from '../../../../src/shared/bots/bot.test-fixture'
import { folderWorkspaceKey } from '../../../../src/shared/workspace/identity/workspace-scope'
import { botRosterFields } from '../../../../src/shared/bot-roster'
import { setStructuredAgentSessionHost } from '../../../../src/main/native-chat/agent-session-wire/host/structured-agent-session-registry'
import { eraseRpcMethods, type RpcContext } from '../../../../src/main/runtime/rpc/core'
import { BOT_METHODS } from '../../../../src/main/runtime/rpc/methods/bots'
import { BOT_ITEMS_METHODS } from '../../../../src/main/runtime/rpc/methods/bots-items'
import { routeBotMail } from '../../../../src/main/runtime/rpc/methods/orchestration/messaging/bot-chat-address'

type Turn = 'peer' | 'mixed' | 'next' | 'owner'

// Same journal shape as bot-request-asker.test.ts. A request steered into a
// turn the owner opened counts even though it isn't the opening message.
function journal(turn: Turn) {
  const text = { kind: 'message', role: 'user', blocks: [{ type: 'text', text: '请转派' }] }
  const request = {
    ...text,
    from: {
      sessionId: 'requester',
      orchestration: { message: 'mail-notice', messages: [{ messageId: turn }] }
    }
  }
  const owner = turn === 'mixed' || turn === 'owner'
  const row = (itemId: string, sequence: number, body: unknown) => ({
    itemId,
    sequence,
    revision: 1,
    observedAt: sequence,
    body
  })
  return {
    complete: true,
    snapshot: {
      items: [
        row('u1', 1, owner ? { ...text, typedBy: { by: 'host' } } : request),
        row('t1', 2, { kind: 'turn', turnId: 'p1', state: 'running', userItemId: 'u1' }),
        ...(turn === 'mixed'
          ? [{ ...row('r1', 3, request), turnScope: { kind: 'turn', turnItemId: 't1' } }]
          : [])
      ],
      submissions: owner
        ? [
            {
              clientMessageId: turn,
              providerItemId: 'u1',
              origin: 'client',
              source: { kind: 'user' }
            }
          ]
        : []
    }
  }
}

export function turnHost() {
  const sessionId = 'bot-group-member-f76d45a0-bb2f-49e8-a2b1-6614ea1ae48c'
  const caller = {
    sessionId,
    orcaSessionId: sessionId,
    address: `orca_session_id:${sessionId}`,
    terminalHandle: null,
    paneKey: null
  }
  const bots = [
    makeTestBot({ id: 'writer', name: '起草', folderWorkspaceId: 'w1', teamVisibility: 'team' }),
    makeTestBot({ id: 'review', name: '校对', folderWorkspaceId: 'w2', teamVisibility: 'team' }),
    makeTestBot({
      id: 'private',
      name: '私人笔记',
      folderWorkspaceId: 'w3',
      teamVisibility: 'personal'
    })
  ]
  let turn: Turn = 'peer'
  const members = bots.map((bot) => ({
    botId: bot.id,
    sessionId: bot.id === 'writer' ? sessionId : `bot-group-member-${randomUUID()}`
  }))
  const records = members.map(({ sessionId: id }, index) => {
    const saved = agentSessionRecordFixture(agentSessionLeaseFixture({ sessionId: id }))
    return agentSessionConversationView({
      ...saved,
      location: {
        ...saved.location,
        workspaceId: folderWorkspaceKey(bots[index].folderWorkspaceId)
      }
    })
  })
  const host = {
    deps: {
      store: {
        latestClearedFrom: () => undefined,
        getConversation: (id: string) => records.find((record) => record.sessionId === id) ?? null
      }
    },
    journalReads: async (id: string) => {
      if (id !== sessionId) {
        throw new Error('读错群成员会话')
      }
      return {
        acceptedSendOfRow: async () => journal(turn).snapshot.submissions[0],
        operationWindow: async () => journal(turn)
      }
    }
  }
  const db = new OrchestrationDb(':memory:')
  db.recordBotConversationActsFor(sessionId, { actsFor: [{ kind: 'owner' }] })
  for (const id of ['peer', 'mixed', 'next']) {
    const source = id === 'next' ? { teamDelegated: true } : { fromPairedComputer: 'guest' }
    db.admitBotRequest({
      rootKey: id,
      fromBotId: null,
      toBotId: 'writer',
      purpose: 'question',
      depth: 1,
      record: JSON.stringify({ ...source, askers: [{ kind: 'unknown' }] }),
      message: { id, from: 'guest', to: caller.address, subject: '请转派', type: 'question' }
    })
  }
  const wakes: string[] = []
  const runtime = {
    notifyMessageArrived: (to: string) => wakes.push(to),
    listOrchestrationWorkerServers: async () => [],
    pairedBotRosters: { lastRead: () => undefined, remember: () => {} },
    listAutomationRuns: () => [],
    getLiveTerminalPaneKey: () => null,
    getTerminalHandleForPaneKey: () => null,
    getTerminalPaneKey: () => null,

    bots: {
      list: () => bots,
      enabled: () => true,
      assertEnabled: () => {},
      roster: async () => bots.map((bot) => ({ ...botRosterFields(bot), specialty: null }))
    },
    lookAround: { botOfLook: () => null, botOfTidyUp: () => null },
    getExternalConversationSeam: () => null,
    getOrchestrationDb: () => db,
    getExistingOrchestrationDbForReceipts: () => db,
    ensureStructuredAgentSessionHost: async () => {},
    botItems: {
      store: () => ({
        byNumber: (number: number) =>
          number === 1
            ? { ownerBotId: 'writer', number, version: 1, status: 'working', chatId: sessionId }
            : null
      })
    }
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only the journal and conversation readers run in this isolated module.
  const installed = host as unknown as Parameters<typeof setStructuredAgentSessionHost>[0]
  setStructuredAgentSessionHost(installed)
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the RPC handlers read fixture identities, journals and a process-local orchestration database.
  const ctx = { runtime, orchestrationCaller: caller } as unknown as RpcContext
  // Group membership and turns are persisted as in bot-group-follow-up-mail.test.ts.
  const { store } = runtimeBotGroups(ctx.runtime)
  store.put({
    id: 'room',
    name: '测试群',
    hostId: 'local',
    revision: 1,
    folder: '/room',
    folderWorkspaceId: 'folder:room',
    createdAt: 0,
    members,
    replyMode: { kind: 'all' }
  })
  for (const id of ['mixed', 'owner']) {
    store.append({
      id: `root-${id}`,
      groupId: 'room',
      author: { kind: 'owner' },
      text: '请转派',
      createdAt: 1,
      turns: [
        { ...members[0], botName: bots[0].name, avatar: null, agent: 'codex', operationId: id }
      ]
    })
  }
  const methods = eraseRpcMethods([...BOT_METHODS, ...BOT_ITEMS_METHODS])
  const call = async (name: string, params: unknown, context = ctx) => {
    const method = methods.find((entry) => entry.name === name)!
    return method.handler(method.params?.parse(params), context)
  }
  return {
    close: () => {
      setStructuredAgentSessionHost(null)
      db.close()
    },
    wakes,
    members,
    messages: (index: number) =>
      db
        .getAllMessagesForHandle(`orca_session_id:${members[index].sessionId}`)
        .map((row) => JSON.parse(db.getBotRequest(row.id)!.record)),
    requests: () =>
      db.db
        .prepare("SELECT to_bot_id FROM bot_requests WHERE from_bot_id='writer' ORDER BY to_bot_id")
        .all(),
    roster: (source: Turn) => {
      turn = source
      return call('bots.roster', { callerSessionId: sessionId, withoutChats: true })
    },
    local: async () => {
      const client = {
        call: async (name: string, params: Record<string, unknown>) => {
          if (
            name !== 'bots.roster' ||
            params.callerSessionId ||
            params.callerTerminalHandle ||
            !params.allComputers
          ) {
            throw new Error('未走普通本机名单')
          }
          return {
            ok: true,
            result: await call(name, params, { ...ctx, orchestrationCaller: undefined })
          }
        }
      }
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: bot list uses only the in-memory RPC client and the JSON flag.
      const command = { client, json: true } as unknown as Parameters<
        (typeof BOT_HANDLERS)['bot list']
      >[0]
      await BOT_HANDLERS['bot list'](command)
    },
    invited: () =>
      call(
        'bots.roster',
        { withoutChats: true },
        {
          ...ctx,
          orchestrationCaller: undefined,
          pairedDeviceId: 'guest',
          accessMode: 'team-read',
          callerScope: { kind: 'bot-share', botId: 'review', accountId: 'guest' }
        }
      ),
    add: () => call('bots.items.add', { title: '核对底稿', forBot: 'bot:私人笔记' }),
    reassign: () =>
      call('bots.items.reassign', { item: '1', expectedVersion: 1, to: 'bot:private' }),
    send: (to = 'bot:私人笔记') =>
      routeBotMail(ctx, {
        from: caller.address,
        sender: caller,
        to,
        routing: { run: undefined },
        params: { type: 'question', subject: '请核对' }
      })
  }
}
