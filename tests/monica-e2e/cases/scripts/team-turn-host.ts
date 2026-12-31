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
              clientMessageId: 'c1',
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
  const record = { sessionId, location: { workspaceId: folderWorkspaceKey('w1') } }
  const host = {
    deps: {
      store: {
        latestClearedFrom: () => undefined,
        getConversation: (id: string) => (id === sessionId ? record : null)
      }
    },
    journalReads: async (id: string) => {
      if (id !== sessionId) {
        throw new Error('读错群成员会话')
      }
      return { operationWindow: async () => journal(turn) }
    }
  }
  const owner = { actsFor: [{ kind: 'owner' }] }
  const db = {
    getActiveDispatchForIdentity: () => undefined,
    getWorkerTerminalResourceByProcessIncarnation: () => undefined,
    hasRecordedStructuredWorkerSession: () => false,
    listBotConversationActsFor: () => new Map([[sessionId, owner]]),
    getBotConversationActsFor: () => owner,
    getPeerMailMessage: () => undefined,
    getBotRequest: (id: string) => {
      if (id !== turn || turn === 'owner') {
        return undefined
      }
      const source = turn === 'next' ? { teamDelegated: true } : { fromPairedComputer: 'guest' }
      return { record: JSON.stringify({ ...source, askers: [{ kind: 'unknown' }] }) }
    }
  }
  const runtime = {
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
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: roster and refused requests use only the local readers above.
  const ctx = { runtime, orchestrationCaller: caller } as unknown as RpcContext
  const methods = eraseRpcMethods([...BOT_METHODS, ...BOT_ITEMS_METHODS])
  const call = async (name: string, params: unknown, context = ctx) => {
    const method = methods.find((entry) => entry.name === name)!
    return method.handler(method.params?.parse(params), context)
  }
  return {
    close: () => setStructuredAgentSessionHost(null),
    roster: (source: Turn) => {
      turn = source
      return call('bots.roster', { callerSessionId: sessionId, withoutChats: true })
    },
    local: () =>
      call('bots.roster', { withoutChats: true }, { ...ctx, orchestrationCaller: undefined }),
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
    send: () =>
      routeBotMail(ctx, {
        from: caller.address,
        sender: caller,
        to: 'bot:私人笔记',
        routing: { run: undefined },
        params: { type: 'question', subject: '请核对' }
      })
  }
}
