import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { AgentSessionRecord } from '../../../../shared/agent-session/lifecycle/agent-session-record'
import { STRUCTURED_WORKER_HANDLE_PREFIX } from '../../../../shared/orchestration/workers/structured-worker-handle'
import type { AgentSessionJournal } from '../../../native-chat/agent-session-journal/journal-store'
import { conversationCommandBlocked } from '../../../native-chat/agent-session-wire/operations/structured-conversation-command-admission'
import type { OrcaRuntimeService } from '../../orca-runtime'
import { OrchestrationDb } from '../db/orchestration-db'
import {
  settleDispatchesForClosedBotItem,
  stopWorkerFromOwnerDock
} from '../../rpc/methods/orchestration/worker-dock-owner-recovery'
import { readWorkerDock } from './worker-dock-read'
import {
  WORKER_DOCK_STALE_STARTING_MS,
  WORKER_DOCK_STALE_STOPPING_MS,
  hasUnsettledWorkerDockDispatch,
  reconcileStaleWorkerDockDispatches
} from './worker-dock-stale-recovery'

const source = '11111111-1111-4111-8111-111111111111'
const party = `orca_session_id:${source}`

let db: OrchestrationDb

beforeEach(() => {
  db = new OrchestrationDb(':memory:')
})

afterEach(() => {
  db.close()
  vi.restoreAllMocks()
})

function createDockDispatch(options?: {
  originRef?: string
  runtimeEpoch?: string
  terminalHandle?: string
  paneKey?: string
  processIncarnation?: string
  state?: 'starting' | 'ready'
}) {
  const task = db.createTask({ runId: 'run_legacy_local', spec: 'Investigate stuck bot chat' })
  const { dispatch } = db.createStartingWorkerDispatch({
    creator: { kind: 'system' },
    maxDepth: 10,
    taskId: task.id,
    runtimeEpoch: options?.runtimeEpoch ?? 'epoch-live',
    startOptions: { agent: 'claude' }
  })
  db.db
    .prepare('UPDATE dispatch_contexts SET creator_orca_session_id = ? WHERE id = ?')
    .run(source, dispatch.id)
  if (options?.originRef) {
    db.db
      .prepare('UPDATE dispatch_contexts SET origin_ref = ? WHERE id = ?')
      .run(options.originRef, dispatch.id)
  }
  if (options?.terminalHandle) {
    const paneKey = options.paneKey ?? `pane_${dispatch.id}`
    const incarnation = options.processIncarnation ?? `inc_${dispatch.id}`
    db.db
      .prepare('UPDATE worker_dispatches SET agent_terminal_handle = ? WHERE dispatch_id = ?')
      .run(options.terminalHandle, dispatch.id)
    db.db
      .prepare(
        'UPDATE dispatch_contexts SET assignee_handle = ?, assignee_pane_key = ?, process_incarnation = ? WHERE id = ?'
      )
      .run(options.terminalHandle, paneKey, incarnation, dispatch.id)
    db.createWorkerTerminalResourceStatement({
      dispatchId: dispatch.id,
      worktreeId: null,
      terminalHandle: options.terminalHandle,
      paneKey,
      processIncarnation: incarnation,
      ownership: 'owned'
    })
  }
  if (options?.state === 'ready') {
    db.db
      .prepare("UPDATE worker_dispatches SET state = 'ready' WHERE dispatch_id = ?")
      .run(dispatch.id)
    db.db
      .prepare("UPDATE dispatch_contexts SET status = 'dispatched' WHERE id = ?")
      .run(dispatch.id)
    db.db.prepare("UPDATE tasks SET status = 'dispatched' WHERE id = ?").run(task.id)
  }
  return { taskId: task.id, dispatchId: dispatch.id }
}

type TerminalMockState = {
  paneKey: string
  processIncarnation: string
  verdict: 'live' | 'exited' | 'unverifiable'
  closeMode: 'kill' | 'not-killed' | 'throw'
  tabRetired?: boolean
  unremintable?: boolean
}

function resolveMockTerminalEntry(
  terminals: Map<string, TerminalMockState>,
  handle: string
): { entry: TerminalMockState; viaRemintedPtyHandle: boolean } | null {
  if (handle.startsWith('pty_')) {
    const base = terminals.get(handle.slice(4))
    return base ? { entry: base, viaRemintedPtyHandle: true } : null
  }
  const entry = terminals.get(handle)
  return entry ? { entry, viaRemintedPtyHandle: false } : null
}

function makeRuntime(
  terminals: Map<string, TerminalMockState>,
  options?: { runtimeId?: string; structuredHostThrows?: boolean }
): OrcaRuntimeService {
  const runtimeId = options?.runtimeId ?? 'epoch-live'
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: supplies the exact runtime hooks used by dock recovery, observation, and stopSingleWorker.
  return {
    getOrchestrationDb: () => db,
    getExistingOrchestrationDb: () => db,
    getRuntimeId: () => runtimeId,
    notifyMessageArrived: vi.fn(),
    getExactWorkerProviderSession: () => null,
    ensureStructuredAgentSessionHost: async () => {
      if (options?.structuredHostThrows) {
        throw new Error('structured host transport failed')
      }
    },
    showTerminal: async (handle: string) => {
      const resolved = resolveMockTerminalEntry(terminals, handle)
      if (!resolved || (!resolved.viaRemintedPtyHandle && resolved.entry.tabRetired)) {
        throw new Error('terminal_handle_stale')
      }
      return {
        connected: resolved.entry.verdict === 'live',
        verdict: resolved.entry.verdict
      }
    },
    closeTerminal: async (handle: string) => {
      const resolved = resolveMockTerminalEntry(terminals, handle)
      if (!resolved) {
        return { closed: false, ptyKilled: false }
      }
      if (resolved.entry.closeMode === 'throw') {
        throw new Error('closeTerminal transport failure')
      }
      if (resolved.entry.closeMode === 'not-killed') {
        resolved.entry.tabRetired = true
        return { closed: true, ptyKilled: false }
      }
      resolved.entry.verdict = 'exited'
      return { closed: true, ptyKilled: true }
    },
    resolveTerminalHandleByProcessIncarnation: (incarnation: string) => {
      for (const [handle, entry] of terminals.entries()) {
        if (entry.processIncarnation === incarnation && !entry.unremintable) {
          return entry.tabRetired ? `pty_${handle}` : handle
        }
      }
      return null
    },
    inspectTerminalProcessIncarnationLiveness: async (incarnation: string) => {
      for (const entry of terminals.values()) {
        if (entry.processIncarnation === incarnation) {
          return entry.verdict
        }
      }
      return 'exited'
    },
    getTerminalPaneKey: (handle: string) =>
      resolveMockTerminalEntry(terminals, handle)?.entry.paneKey ?? null,
    getTerminalProcessIncarnation: (handle: string) =>
      resolveMockTerminalEntry(terminals, handle)?.entry.processIncarnation ?? null
  } as unknown as OrcaRuntimeService
}

async function checkClearBlocked() {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: conversationCommandBlocked inspects only readWork, adapter, and hasUnsettledWorkerDockDispatches.
  const journal = {} as AgentSessionJournal
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: conversationCommandBlocked inspects only lease/rewind fields on record.
  const record = { lease: {} } as AgentSessionRecord
  return conversationCommandBlocked(
    {
      sessionId: source,
      fence: 1,
      journal,
      adapter: { backgroundTaskStops: () => ({ supportsTaskStop: true, supportsStopAll: true }) },
      hasUnsettledWorkerDockDispatches: (sid) => hasUnsettledWorkerDockDispatch(db, sid),
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: provides idle at-rest state fields.
      readWork: (async () => ({
        state: {
          liveFence: null,
          activeTurn: null,
          commandAdmission: { promptPending: false, owesSend: false, handoverOwesSend: false }
        }
      })) as unknown as NonNullable<Parameters<typeof conversationCommandBlocked>[0]['readWork']>
    },
    record,
    { views: [], open: false },
    'at-rest'
  )
}

it('retains stop_unknown visibility, terminal ownership, and /clear blocking when close throws, ptyKilled is false, or structured stop throws, and settles only once exit or kill is proven', async () => {
  const terminals = new Map<string, TerminalMockState>()
  const closeThrows = createDockDispatch({
    terminalHandle: 'term_throw',
    paneKey: 'pane_throw',
    processIncarnation: 'inc_throw',
    state: 'ready'
  })
  terminals.set('term_throw', {
    paneKey: 'pane_throw',
    processIncarnation: 'inc_throw',
    verdict: 'live',
    closeMode: 'throw'
  })

  const ptyNotKilled = createDockDispatch({
    terminalHandle: 'term_not_killed',
    paneKey: 'pane_not_killed',
    processIncarnation: 'inc_not_killed',
    state: 'ready'
  })
  terminals.set('term_not_killed', {
    paneKey: 'pane_not_killed',
    processIncarnation: 'inc_not_killed',
    verdict: 'live',
    closeMode: 'not-killed'
  })

  const structSessionId = '22222222-2222-4222-8222-222222222222'
  const structHandle = `${STRUCTURED_WORKER_HANDLE_PREFIX}${structSessionId}`
  const structuredThrows = createDockDispatch({
    terminalHandle: structHandle,
    paneKey: `agent-session:${structSessionId}`,
    processIncarnation: `structured-agent-session:${structSessionId}`,
    state: 'ready'
  })

  const runtime = makeRuntime(terminals, { structuredHostThrows: true })

  // 1. closeTerminal throws -> remains stop_unknown, visible, owned, /clear blocked
  const throwReceipt = await stopWorkerFromOwnerDock(runtime, closeThrows.dispatchId, undefined)
  expect(throwReceipt.state).toBe('stop_unknown')
  expect(db.getWorkerDispatch(closeThrows.dispatchId)?.state).toBe('stop_unknown')
  expect(db.getWorkerTerminalResourceByOwner(closeThrows.dispatchId)?.ownership_state).toBe('owned')

  // 2. closeTerminal returns ptyKilled: false (initial, unremintable retry, & reminted retry) -> remains stop_unknown, visible, owned
  const notKilledReceipt = await stopWorkerFromOwnerDock(
    runtime,
    ptyNotKilled.dispatchId,
    undefined
  )
  expect(notKilledReceipt.state).toBe('stop_unknown')
  terminals.get('term_not_killed')!.unremintable = true
  const unremintableLiveRetry = await stopWorkerFromOwnerDock(
    runtime,
    ptyNotKilled.dispatchId,
    undefined
  )
  expect(unremintableLiveRetry.state).toBe('stop_unknown')
  terminals.get('term_not_killed')!.unremintable = false
  const notKilledRetry = await stopWorkerFromOwnerDock(runtime, ptyNotKilled.dispatchId, undefined)
  expect(notKilledRetry.state).toBe('stop_unknown')
  expect(db.getWorkerTerminalResourceByOwner(ptyNotKilled.dispatchId)?.ownership_state).toBe(
    'owned'
  )

  // 3. Structured worker stop returns { stopped: false } AND structured host throw -> remains stop_unknown, visible, owned
  const runtimeNormalHost = makeRuntime(terminals)
  const structNotStopped = await stopWorkerFromOwnerDock(
    runtimeNormalHost,
    structuredThrows.dispatchId,
    undefined
  )
  expect(structNotStopped.state).toBe('stop_unknown')
  const structNotStoppedRetry = await stopWorkerFromOwnerDock(
    runtimeNormalHost,
    structuredThrows.dispatchId,
    undefined
  )
  expect(structNotStoppedRetry.state).toBe('stop_unknown')
  const structThrowRetry = await stopWorkerFromOwnerDock(
    runtime,
    structuredThrows.dispatchId,
    undefined
  )
  expect(structThrowRetry.state).toBe('stop_unknown')
  expect(db.getWorkerTerminalResourceByOwner(structuredThrows.dispatchId)?.ownership_state).toBe(
    'owned'
  )

  // 4. Same-runtime non-awaiting_agent starting worker (!handle && !resource) must NOT blindly settle to stopped
  const inFlightStarting = createDockDispatch()
  await expect(
    stopWorkerFromOwnerDock(runtime, inFlightStarting.dispatchId, undefined)
  ).rejects.toMatchObject({ code: 'dispatch_inactive' })
  expect(db.getWorkerDispatch(inFlightStarting.dispatchId)?.state).toBe('starting')

  // All failed stops remain visible & retryable in dock, while in-flight starting is visible & non-stoppable, and /clear remains blocked!
  const rowsWhileFailed = readWorkerDock(db, { party, direction: 'around', currentOnly: true }).rows
  expect(rowsWhileFailed.map((r) => r.dispatchId).sort()).toEqual(
    [
      closeThrows.dispatchId,
      inFlightStarting.dispatchId,
      ptyNotKilled.dispatchId,
      structuredThrows.dispatchId
    ].sort()
  )
  expect(rowsWhileFailed.find((r) => r.dispatchId === inFlightStarting.dispatchId)?.stoppable).toBe(
    false
  )
  expect(
    rowsWhileFailed
      .filter((r) => r.dispatchId !== inFlightStarting.dispatchId)
      .every((r) => r.stoppable)
  ).toBe(true)
  expect(await checkClearBlocked()).toMatchObject({
    code: 'agent_session_operation_invalid',
    details: { reason: 'workerTaskOpen' }
  })

  // 5. Positive settlement once kill succeeds or process is proven exited/missing
  terminals.get('term_throw')!.verdict = 'exited'
  terminals.get('term_not_killed')!.closeMode = 'kill'
  const settledExited = await stopWorkerFromOwnerDock(runtime, closeThrows.dispatchId, undefined)
  expect(settledExited.state).toBe('stopped')
  expect(db.getWorkerTerminalResourceByOwner(closeThrows.dispatchId)?.ownership_state).toBe(
    'released'
  )

  const settledKilled = await stopWorkerFromOwnerDock(runtime, ptyNotKilled.dispatchId, undefined)
  expect(settledKilled.state).toBe('stopped')
  expect(db.getWorkerTerminalResourceByOwner(ptyNotKilled.dispatchId)?.ownership_state).toBe(
    'released'
  )

  // Still blocked while structuredThrows & inFlightStarting remain unsettled
  expect(await checkClearBlocked()).toMatchObject({
    details: { reason: 'workerTaskOpen' }
  })

  // Once structuredThrows & inFlightStarting are settled, dock empties and /clear is admitted
  db.db
    .prepare("UPDATE worker_dispatches SET state = 'stopped' WHERE dispatch_id IN (?, ?)")
    .run(structuredThrows.dispatchId, inFlightStarting.dispatchId)
  expect(readWorkerDock(db, { party, direction: 'around', currentOnly: true }).rows).toEqual([])
  expect(await checkClearBlocked()).toBeNull()
})

it('re-probes timed-out starting and stopping dispatches before reclaiming, keeping live processes visible, owned, and blocking /clear while reclaiming proven-exited ones', async () => {
  const now = 1_800_000_000_000
  const terminals = new Map<string, TerminalMockState>()

  const timedOutStarting = createDockDispatch({
    terminalHandle: 'term_start_live',
    paneKey: 'pane_start_live',
    processIncarnation: 'inc_start_live'
  })
  terminals.set('term_start_live', {
    paneKey: 'pane_start_live',
    processIncarnation: 'inc_start_live',
    verdict: 'live',
    closeMode: 'kill'
  })
  db.db
    .prepare('UPDATE worker_dock_facts SET changed_at = ? WHERE dispatch_id = ?')
    .run(now - WORKER_DOCK_STALE_STARTING_MS - 1_000, timedOutStarting.dispatchId)

  const timedOutStopping = createDockDispatch({
    terminalHandle: 'term_stop_live',
    paneKey: 'pane_stop_live',
    processIncarnation: 'inc_stop_live',
    state: 'ready'
  })
  terminals.set('term_stop_live', {
    paneKey: 'pane_stop_live',
    processIncarnation: 'inc_stop_live',
    verdict: 'live',
    closeMode: 'kill'
  })
  db.beginWorkerStop(timedOutStopping.dispatchId, 'epoch-live')
  db.db
    .prepare('UPDATE worker_dock_facts SET changed_at = ? WHERE dispatch_id = ?')
    .run(now - WORKER_DOCK_STALE_STOPPING_MS - 1_000, timedOutStopping.dispatchId)

  const canceledItemDispatch = createDockDispatch({
    originRef: 'bot-item:item_cancel_1',
    terminalHandle: 'term_cancel',
    paneKey: 'pane_cancel',
    processIncarnation: 'inc_cancel',
    state: 'ready'
  })
  terminals.set('term_cancel', {
    paneKey: 'pane_cancel',
    processIncarnation: 'inc_cancel',
    verdict: 'live',
    closeMode: 'kill'
  })

  const doneItemLiveDispatch = createDockDispatch({
    originRef: 'bot-item:item_done_1',
    terminalHandle: 'term_done_live',
    paneKey: 'pane_done_live',
    processIncarnation: 'inc_done_live',
    state: 'ready'
  })
  terminals.set('term_done_live', {
    paneKey: 'pane_done_live',
    processIncarnation: 'inc_done_live',
    verdict: 'live',
    closeMode: 'kill'
  })

  const heavySetupStarting = createDockDispatch()
  db.db
    .prepare('UPDATE worker_dock_facts SET changed_at = ? WHERE dispatch_id = ?')
    .run(now - WORKER_DOCK_STALE_STARTING_MS - 1_000, heavySetupStarting.dispatchId)

  const runtime = makeRuntime(terminals)

  // Both timeout thresholds exceeded, but PTYs are LIVE or UNVERIFIABLE (or heavy setup in same runtime) -> must NOT reclaim!
  await reconcileStaleWorkerDockDispatches(db, source, runtime, now)
  expect(db.getWorkerDispatch(timedOutStarting.dispatchId)?.state).toBe('starting')
  expect(db.getWorkerDispatch(timedOutStopping.dispatchId)?.state).toBe('stopping')
  expect(db.getWorkerDispatch(heavySetupStarting.dispatchId)?.state).toBe('starting')
  terminals.get('term_start_live')!.verdict = 'unverifiable'
  terminals.get('term_stop_live')!.verdict = 'unverifiable'
  await reconcileStaleWorkerDockDispatches(db, source, runtime, now + 15_000)
  expect(db.getWorkerDispatch(timedOutStarting.dispatchId)?.state).toBe('starting')
  expect(db.getWorkerDispatch(timedOutStopping.dispatchId)?.state).toBe('stopping')
  expect(db.getWorkerDispatch(heavySetupStarting.dispatchId)?.state).toBe('starting')
  expect(db.getWorkerTerminalResourceByOwner(timedOutStarting.dispatchId)?.ownership_state).toBe(
    'owned'
  )
  expect(db.getWorkerTerminalResourceByOwner(timedOutStopping.dispatchId)?.ownership_state).toBe(
    'owned'
  )
  const visibleWhileLive = readWorkerDock(db, {
    party,
    direction: 'around',
    currentOnly: true
  }).rows
  expect(visibleWhileLive.map((r) => r.dispatchId)).toEqual(
    expect.arrayContaining([
      timedOutStarting.dispatchId,
      timedOutStopping.dispatchId,
      heavySetupStarting.dispatchId
    ])
  )
  expect(await checkClearBlocked()).toMatchObject({
    code: 'agent_session_operation_invalid',
    details: { reason: 'workerTaskOpen' }
  })

  // Once timed-out PTYs actually exit, re-probe reclaims them and releases terminal resources
  terminals.get('term_start_live')!.verdict = 'exited'
  terminals.get('term_stop_live')!.verdict = 'exited'
  await reconcileStaleWorkerDockDispatches(db, source, runtime, now + 30_000)
  expect(db.getWorkerDispatch(timedOutStarting.dispatchId)?.state).toBe('stopped')
  expect(db.getWorkerDispatch(timedOutStopping.dispatchId)?.state).toBe('stopped')
  expect(db.getWorkerTerminalResourceByOwner(timedOutStarting.dispatchId)?.ownership_state).toBe(
    'released'
  )
  expect(db.getWorkerTerminalResourceByOwner(timedOutStopping.dispatchId)?.ownership_state).toBe(
    'released'
  )

  // Closed Bot Item: canceled kills & settles; done preserves live worker & owned resource
  await settleDispatchesForClosedBotItem(runtime, 'item_cancel_1', 'canceled')
  expect(db.getWorkerDispatch(canceledItemDispatch.dispatchId)?.state).toBe('stopped')
  expect(
    db.getWorkerTerminalResourceByOwner(canceledItemDispatch.dispatchId)?.ownership_state
  ).toBe('released')

  await settleDispatchesForClosedBotItem(runtime, 'item_done_1', 'done')
  expect(db.getWorkerDispatch(doneItemLiveDispatch.dispatchId)?.state).toBe('ready')
  expect(
    db.getWorkerTerminalResourceByOwner(doneItemLiveDispatch.dispatchId)?.ownership_state
  ).toBe('owned')

  // Closed DB throws instead of returning false from hasUnsettledWorkerDockDispatch
  const closedDb = new OrchestrationDb(':memory:')
  closedDb.close()
  expect(() => hasUnsettledWorkerDockDispatch(closedDb, source)).toThrow()
})
