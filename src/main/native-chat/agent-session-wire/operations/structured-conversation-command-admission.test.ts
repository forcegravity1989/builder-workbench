import { expect, it } from 'vitest'
import { activeProviderContext } from '../../../../shared/agent-session/conversation-context/agent-session-provider-context'
import type { AgentSessionRecord } from '../../../../shared/agent-session/lifecycle/agent-session-record'
import { computeAgentSessionPayloadFingerprint } from '../../../../shared/agent-session/lifecycle/operations/agent-session-mutation-envelope'
import type { AgentChildWorkView } from '../../../../shared/agent-status/child-work/agent-status-child-work-view'
import { OrchestrationDb } from '../../../runtime/orchestration/db/orchestration-db'
import { hasUnsettledWorkerDockDispatch } from '../../../runtime/orchestration/dock/worker-dock-stale-recovery'
import type { AgentSessionJournal } from '../../agent-session-journal/journal-store'
import { hostTestOperationId } from '../host/testing/structured-agent-session-host-test-data.test-fixture'
import {
  QUEUED_RIG_CALLER,
  createQueuedMessageTestRig
} from '../host/testing/structured-agent-session-queued-message-rig.test-fixture'
import { conversationCommandBlocked } from './structured-conversation-command-admission'

function makeContext(
  liveFence: number | null,
  hasUnsettledDock: boolean | (() => boolean) = false
) {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: conversationCommandBlocked reads only readWork, adapter.backgroundTaskStops, and hasUnsettledWorkerDockDispatches.
  const journal = {} as AgentSessionJournal
  return {
    sessionId: 'session-1',
    fence: 1,
    journal,
    adapter: {
      backgroundTaskStops: () => ({ supportsTaskStop: true, supportsStopAll: false })
    },
    hasUnsettledWorkerDockDispatches:
      typeof hasUnsettledDock === 'function' ? hasUnsettledDock : () => hasUnsettledDock,
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: supplies the exact state fields conversationCommandBlocked inspects.
    readWork: (async () => ({
      state: {
        liveFence,
        activeTurn: null,
        commandAdmission: {
          promptPending: false,
          owesSend: false,
          handoverOwesSend: false
        }
      }
    })) as unknown as NonNullable<Parameters<typeof conversationCommandBlocked>[0]['readWork']>
  }
}

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: conversationCommandBlocked checks only rewind and lease handoff fields.
const record = { lease: {} } as AgentSessionRecord

function childView(state: AgentChildWorkView['state'], stoppable = false): AgentChildWorkView {
  return {
    id: `child-${state}`,
    providerId: `prov-${state}`,
    kind: 'command',
    state,
    membership: 'live',
    firstObservedAt: 1,
    observedAt: 2,
    stoppable,
    invocation: { invocationId: `inv-${state}`, generation: 1 }
  }
}

it('blocks /clear on unsettled worker dispatches, dispatch query errors, and live-fence active child work even at-rest, while preserving messages and admitting once settled', async () => {
  const ctx = makeContext(1, false)

  const activeBlocked = await conversationCommandBlocked(ctx, record, {
    views: [childView('working', true)],
    open: true
  })
  expect(activeBlocked).toMatchObject({
    code: 'agent_session_operation_invalid',
    details: { reason: 'backgroundTasksRunning' }
  })

  const unverifiableBlocked = await conversationCommandBlocked(ctx, record, {
    views: [childView('unverifiable')],
    open: true
  })
  expect(unverifiableBlocked).toMatchObject({
    code: 'agent_session_operation_invalid',
    details: { reason: 'backgroundTasksRunning' }
  })

  // [P1-1] With liveFence !== null, working/waiting child views still block even when admission === 'at-rest'
  const liveFenceWorkingBlockedAtRest = await conversationCommandBlocked(
    ctx,
    record,
    { views: [childView('working', true)], open: true },
    'at-rest'
  )
  expect(liveFenceWorkingBlockedAtRest).toMatchObject({
    code: 'agent_session_operation_invalid',
    details: { reason: 'backgroundTasksRunning' }
  })
  const liveFenceWaitingBlockedAtRest = await conversationCommandBlocked(
    ctx,
    record,
    { views: [childView('waiting')], open: true },
    'at-rest'
  )
  expect(liveFenceWaitingBlockedAtRest).toMatchObject({
    code: 'agent_session_operation_invalid',
    details: { reason: 'backgroundTasksRunning' }
  })

  const unsettledDockBlockedAtRest = await conversationCommandBlocked(
    makeContext(null, true),
    record,
    { views: [], open: false },
    'at-rest'
  )
  expect(unsettledDockBlockedAtRest).toMatchObject({
    code: 'agent_session_operation_invalid',
    details: { reason: 'workerTaskOpen' }
  })

  const provenFailedAllowed = await conversationCommandBlocked(ctx, record, {
    views: [childView('blocked')],
    open: true
  })
  expect(provenFailedAllowed).toBeNull()

  // Genuinely at rest (liveFence === null) with settled dispatches allows /clear
  const atRestAllowed = await conversationCommandBlocked(
    makeContext(null, false),
    record,
    { views: [childView('working', true)], open: true },
    'at-rest'
  )
  expect(atRestAllowed).toBeNull()

  // [P2] End-to-end idle chat with only open worker dispatches:
  // query failure refuses /clear and preserves messages -> recovery while open still blocks -> settlement admits /clear.
  const db = new OrchestrationDb(':memory:')
  let injectQueryError = false
  const rig = await createQueuedMessageTestRig({
    hostDeps: {
      hasUnsettledWorkerDockDispatches: (sid) => {
        if (injectQueryError) {
          throw new Error('SQLITE_IOERR: simulated worker_dock_facts read error')
        }
        return hasUnsettledWorkerDockDispatch(db, sid)
      }
    }
  })
  try {
    const sessionId = rig.store.listRecords()[0]!.sessionId
    const sentId = await rig.workingSend()
    await rig.settleAccepted(sentId, 'turn-1')
    await rig.quitRestartHostProcess()

    const hasUserMessageInActiveContext = async () => {
      const history = await rig.host.history({ sessionId, direction: 'tail' })
      expect(history.ok).toBe(true)
      return (
        history.ok &&
        history.page.items.some(
          (item) =>
            item.body.kind === 'message' &&
            item.body.blocks.some((b) => b.type === 'text' && b.text === 'work on this')
        )
      )
    }
    expect(await hasUserMessageInActiveContext()).toBe(true)

    const task = db.createTask({ runId: 'run_legacy_local', spec: 'Background worker task' })
    const { dispatch } = db.createStartingWorkerDispatch({
      creator: { kind: 'system' },
      maxDepth: 10,
      taskId: task.id,
      runtimeEpoch: 'epoch-live',
      startOptions: { agent: 'claude' }
    })
    db.db
      .prepare('UPDATE dispatch_contexts SET creator_orca_session_id = ?, status = ? WHERE id = ?')
      .run(sessionId, 'dispatched', dispatch.id)
    db.db
      .prepare("UPDATE worker_dispatches SET state = 'ready' WHERE dispatch_id = ?")
      .run(dispatch.id)

    const runClear = () => {
      const fields = { command: 'clear' as const }
      return rig.host.conversationCommand(QUEUED_RIG_CALLER, {
        envelope: {
          sessionId,
          clientOperationId: hostTestOperationId(),
          expectedRuntimeFence: rig.store.getRecord(sessionId)!.lease.runtimeFence,
          payloadFingerprint: computeAgentSessionPayloadFingerprint({
            method: 'agentSession.conversationCommand',
            sessionId,
            fields
          })
        },
        command: 'clear'
      })
    }

    // 1. Inject query error -> /clear refused with retryable journalUnavailable, message & active context preserved
    injectQueryError = true
    const refusedOnQueryError = await runClear()
    expect(refusedOnQueryError).toMatchObject({
      ok: false,
      refusal: {
        code: 'agent_session_journal_unreadable',
        details: { reason: 'journalUnavailable' }
      }
    })
    expect(await hasUserMessageInActiveContext()).toBe(true)
    expect(rig.store.getConversation(sessionId)?.conversationCommand).toBeUndefined()
    expect(activeProviderContext(rig.store.getRecord(sessionId)!).head).not.toBeNull()

    // 2. Query recovers while dispatch is still open -> refused with workerTaskOpen, message still preserved
    injectQueryError = false
    const refusedWhileOpen = await runClear()
    expect(refusedWhileOpen).toMatchObject({
      ok: false,
      refusal: {
        code: 'agent_session_operation_invalid',
        details: { reason: 'workerTaskOpen' }
      }
    })
    expect(await hasUserMessageInActiveContext()).toBe(true)
    expect(rig.store.getConversation(sessionId)?.conversationCommand).toBeUndefined()
    expect(activeProviderContext(rig.store.getRecord(sessionId)!).head).not.toBeNull()

    // A failed Stop is still open, even when the chat itself is idle.
    db.db
      .prepare("UPDATE worker_dispatches SET state = 'stop_unknown' WHERE dispatch_id = ?")
      .run(dispatch.id)
    expect(await runClear()).toMatchObject({
      ok: false,
      refusal: { code: 'agent_session_operation_invalid', details: { reason: 'workerTaskOpen' } }
    })
    expect(await hasUserMessageInActiveContext()).toBe(true)
    expect(rig.store.getConversation(sessionId)?.conversationCommand).toBeUndefined()

    // 3. Dispatch settles -> /clear succeeds and clears active provider context
    db.db
      .prepare("UPDATE worker_dispatches SET state = 'stopped' WHERE dispatch_id = ?")
      .run(dispatch.id)
    const admittedAfterSettle = await runClear()
    expect(admittedAfterSettle).toMatchObject({
      ok: true,
      value: { command: 'clear', state: 'completed' }
    })
    expect(rig.store.getConversation(sessionId)?.conversationCommand).toMatchObject({
      command: 'clear',
      phase: 'committed',
      state: 'completed'
    })
    expect(activeProviderContext(rig.store.getRecord(sessionId)!).head).toBeNull()
  } finally {
    await rig.dispose()
    db.close()
  }
})
