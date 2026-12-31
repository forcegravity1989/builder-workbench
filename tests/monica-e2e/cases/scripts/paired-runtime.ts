import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { agentSessionConversationView } from '../../../../src/shared/agent-session/lifecycle/leases/agent-session-conversation-view'
import {
  agentSessionLeaseFixture,
  agentSessionRecordFixture
} from '../../../../src/shared/agent-session/lifecycle/records/agent-session-record.test-fixture'
import { folderWorkspaceKey } from '../../../../src/shared/workspace/identity/workspace-scope'
import { makeTestBot } from '../../../../src/shared/bots/bot.test-fixture'
import {
  ORCHESTRATION_PERSON_APPROVALS_CLIENT_CAPABILITY,
  ORCHESTRATION_CONTRACT_VERSION
} from '../../../../src/shared/orchestration/orchestration-runtime-capabilities'
import { setStructuredAgentSessionHost } from '../../../../src/main/native-chat/agent-session-wire/host/structured-agent-session-registry'
import { RpcDispatcher } from '../../../../src/main/runtime/rpc/dispatcher'
import { ORCHESTRATION_PEER_MAIL_METHODS } from '../../../../src/main/runtime/rpc/methods/orchestration/federation/peer-mail-methods'
import { PAIRED_SERVER_ASKS_METHODS } from '../../../../src/main/runtime/rpc/methods/paired-server-asks/paired-server-asks-methods'
import type { updateBot } from './team-access-handlers'
import { OrchestrationDb, incomingId } from './team-access-handlers'
export function pairedRuntime(phase: string) {
  const db = new OrchestrationDb(':memory:')
  const device = 'visitor'
  const environmentId = incomingId(device)
  const session = randomUUID()
  const address = `orca_session_id:${session}`
  let target = makeTestBot({
    id: 'writer',
    name: '校对',
    folderWorkspaceId: 'draft',
    teamVisibility: 'team'
  })
  const saved = agentSessionRecordFixture(agentSessionLeaseFixture({ sessionId: session }))
  const record = agentSessionConversationView({
    ...saved,
    location: { ...saved.location, workspaceId: folderWorkspaceKey(target.folderWorkspaceId) }
  })
  const devId = randomUUID()
  const dev = makeTestBot({
    id: 'dev',
    name: '研发',
    folderWorkspaceId: 'dev',
    teamVisibility: 'team'
  })
  const devSaved = agentSessionRecordFixture(agentSessionLeaseFixture({ sessionId: devId }))
  const devRecord = agentSessionConversationView({
    ...devSaved,
    location: { ...devSaved.location, workspaceId: folderWorkspaceKey(dev.folderWorkspaceId) }
  })
  const chats = [record, devRecord]
  let opening: unknown
  const host = {
    journalReads: async () => ({
      promptItem: async () => null,
      operationWindow: async () => ({
        complete: true,
        snapshot: {
          items: [
            { itemId: 'u', sequence: 1, observedAt: 1, revision: 1, body: opening },
            {
              itemId: 't',
              sequence: 2,
              observedAt: 2,
              revision: 1,
              body: { kind: 'turn', turnId: 't', state: 'running', userItemId: 'u' }
            }
          ],
          submissions: []
        }
      })
    }),
    captureAgentStartDestination: async (id: string) => id,
    appendAgentStart: async () => {},
    deps: {
      store: {
        getConversation: (id: string) => chats.find((c) => c.sessionId === id) ?? null,
        listConversations: () => chats
      }
    },
    conversation: async () => ({
      journal: { queuedMessages: { failureHolds: async () => false } }
    }),
    publishBackgroundTasks: () => {}
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: standalone process supplies only Orca's chat record and queue read for the test chat.
  const offlineHost = host as unknown as Parameters<typeof setStructuredAgentSessionHost>[0]
  setStructuredAgentSessionHost(offlineHost)
  const wakes: string[] = []
  let notices = 0
  const adapter = {
    getExternalConversationSeam: () => null,
    listAutomationRuns: () => [],
    getTerminalHandleForPaneKey: () => null,
    getTerminalPaneKey: () => null,
    getLiveTerminalPaneKey: () => null,
    getRuntimeId: () => 'offline',
    getOrchestrationDb: () => db,
    getExistingOrchestrationDbForReceipts: () => db,
    bots: {
      list: () => (phase === 'original' ? [target] : [target, dev]),
      enabled: () => true,
      update: async (id: string, apply: (bot: typeof target) => Partial<typeof target>) => {
        assert.equal(id, target.id)
        target = { ...target, ...apply(target) }
        return target
      }
    },
    lookAround: { botOfLook: () => null, botOfTidyUp: () => null },
    botItems: {
      store: () => ({
        byNumber: async (n: number) =>
          n === 7 ? { uid: 'item-7', number: n, ownerBotId: target.id, chatId: session } : null
      })
    },
    readMachineName: () => '乙',
    readPairedDeviceName: (id: string) => (id === device ? '甲' : null),
    ensureStructuredAgentSessionHost: async () => {},
    notifyBotsChanged: () => {
      notices++
    },
    notifyMessageArrived: (to: string) => wakes.push(to),
    orchestrationSenderNames: {
      sender: () => ({ name: target.name, party: { orcaSessionId: null } })
    }
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: RPC uses only the isolated runtime directory, session records and message database.
  const runtime = adapter as unknown as Parameters<typeof updateBot>[1]['runtime']
  const dispatcher = new RpcDispatcher({
    runtime,
    methods: [...ORCHESTRATION_PEER_MAIL_METHODS, ...PAIRED_SERVER_ASKS_METHODS]
  })
  const rpc = (method: string, params: Record<string, unknown>, owner = false) =>
    dispatcher.dispatch(
      {
        id: randomUUID(),
        authToken: 'fixture',
        method,
        params,
        orchestrationContractVersion: ORCHESTRATION_CONTRACT_VERSION
      },
      owner
        ? { caller: { kind: 'desktop' } }
        : {
            authenticatedCallerFingerprint: 'pairing',
            pairedDeviceId: device,
            caller: { kind: 'paired-device', deviceId: device },
            clientKind: 'runtime',
            clientCapabilities: [ORCHESTRATION_PERSON_APPROVALS_CLIENT_CAPABILITY],
            accessMode: 'team-read',
            currentPairedAccess: () => 'team-read'
          }
    )

  const setOpening = (value: unknown) => {
    opening = value
  }
  const noticeCount = () => notices
  return {
    db,
    device,
    environmentId,
    session,
    address,
    get target() {
      return target
    },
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
  }
}
