import { afterEach, beforeEach, expect, it, vi } from 'vitest'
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

function createDockDispatch(options?: { originRef?: string; runtimeEpoch?: string }) {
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
  return { taskId: task.id, dispatchId: dispatch.id }
}

function makeRuntime(runtimeId = 'epoch-live'): OrcaRuntimeService {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: supplies the exact runtime hooks used by dock recovery and stopSingleWorker.
  return {
    getOrchestrationDb: () => db,
    getExistingOrchestrationDb: () => db,
    getRuntimeId: () => runtimeId,
    notifyMessageArrived: vi.fn(),
    ensureStructuredAgentSessionHost: async () => undefined,
    showTerminal: async () => null,
    closeTerminal: async () => ({ closed: false, ptyKilled: false }),
    resolveTerminalHandleByProcessIncarnation: () => null,
    getTerminalPaneKey: () => null,
    getTerminalProcessIncarnation: () => null
  } as unknown as OrcaRuntimeService
}

it('keeps live ready workers untouched while marking starting and stop_unknown rows stoppable and settling unconfirmed owner stops', async () => {
  const runtime = makeRuntime('epoch-live')
  const live = createDockDispatch()
  db.db
    .prepare("UPDATE worker_dispatches SET state = 'ready' WHERE dispatch_id = ?")
    .run(live.dispatchId)
  db.db
    .prepare("UPDATE dispatch_contexts SET status = 'dispatched' WHERE id = ?")
    .run(live.dispatchId)
  db.db.prepare("UPDATE tasks SET status = 'dispatched' WHERE id = ?").run(live.taskId)

  const deadReady = createDockDispatch()
  db.db
    .prepare(
      "UPDATE worker_dispatches SET state = 'ready', agent_terminal_handle = 'term_gone' WHERE dispatch_id = ?"
    )
    .run(deadReady.dispatchId)
  db.db
    .prepare("UPDATE dispatch_contexts SET status = 'dispatched' WHERE id = ?")
    .run(deadReady.dispatchId)

  const stuckStarting = createDockDispatch()

  reconcileStaleWorkerDockDispatches(db, source, runtime, Date.now())
  const beforeRows = readWorkerDock(db, { party, direction: 'around', currentOnly: true }).rows
  expect(beforeRows.find((r) => r.dispatchId === live.dispatchId)?.stoppable).toBe(true)
  expect(beforeRows.find((r) => r.dispatchId === deadReady.dispatchId)?.stoppable).toBe(true)
  expect(beforeRows.find((r) => r.dispatchId === stuckStarting.dispatchId)?.stoppable).toBe(true)

  const deadStop = await stopWorkerFromOwnerDock(runtime, deadReady.dispatchId, undefined)
  expect(deadStop.state).toBe('stopped')
  const startingStop = await stopWorkerFromOwnerDock(runtime, stuckStarting.dispatchId, undefined)
  expect(startingStop.state).toBe('stopped')

  const afterRows = readWorkerDock(db, { party, direction: 'around', currentOnly: true }).rows
  expect(afterRows.map((r) => r.dispatchId)).toEqual([live.dispatchId])
  expect(db.getWorkerDispatch(live.dispatchId)?.state).toBe('ready')
})

it('auto-reclaims timed-out stopping/starting dispatches and canceled bot-item dispatches while preserving live dispatches on done items', async () => {
  const now = 1_800_000_000_000
  const runtime = makeRuntime('epoch-live')

  const stuckStopping = createDockDispatch()
  db.db
    .prepare("UPDATE worker_dispatches SET state = 'ready' WHERE dispatch_id = ?")
    .run(stuckStopping.dispatchId)
  db.beginWorkerStop(stuckStopping.dispatchId, 'epoch-live')
  db.db
    .prepare('UPDATE worker_dock_facts SET changed_at = ? WHERE dispatch_id = ?')
    .run(now - WORKER_DOCK_STALE_STOPPING_MS - 1_000, stuckStopping.dispatchId)

  const timedOutStarting = createDockDispatch()
  db.db
    .prepare('UPDATE worker_dock_facts SET changed_at = ? WHERE dispatch_id = ?')
    .run(now - WORKER_DOCK_STALE_STARTING_MS - 1_000, timedOutStarting.dispatchId)

  const canceledItemDispatch = createDockDispatch({ originRef: 'bot-item:item_cancel_1' })
  db.db
    .prepare("UPDATE worker_dispatches SET state = 'ready' WHERE dispatch_id = ?")
    .run(canceledItemDispatch.dispatchId)

  const doneItemLiveDispatch = createDockDispatch({ originRef: 'bot-item:item_done_1' })
  db.db
    .prepare("UPDATE worker_dispatches SET state = 'ready' WHERE dispatch_id = ?")
    .run(doneItemLiveDispatch.dispatchId)
  // Simulate a live terminal worker so marking item done must not kill it.
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: overrides terminal inspection hooks for live PTY check.
  const runtimeWithLivePty = {
    ...runtime,
    showTerminal: async () => ({ connected: true, verdict: 'live' as const }),
    getTerminalPaneKey: () => 'pane_live',
    getTerminalProcessIncarnation: () => 'inc_live'
  } as unknown as OrcaRuntimeService
  db.db
    .prepare(
      "UPDATE worker_dispatches SET agent_terminal_handle = 'term_live' WHERE dispatch_id = ?"
    )
    .run(doneItemLiveDispatch.dispatchId)
  db.db
    .prepare(
      "UPDATE dispatch_contexts SET status = 'dispatched', assignee_handle = 'term_live', assignee_pane_key = 'pane_live', process_incarnation = 'inc_live' WHERE id = ?"
    )
    .run(doneItemLiveDispatch.dispatchId)

  reconcileStaleWorkerDockDispatches(db, source, runtime, now)
  expect(db.getWorkerDispatch(stuckStopping.dispatchId)?.state).toBe('stopped')
  expect(db.getWorkerDispatch(timedOutStarting.dispatchId)?.state).toBe('stopped')

  await settleDispatchesForClosedBotItem(runtime, 'item_cancel_1', 'canceled')
  expect(db.getWorkerDispatch(canceledItemDispatch.dispatchId)?.state).toBe('stopped')

  await settleDispatchesForClosedBotItem(runtimeWithLivePty, 'item_done_1', 'done')
  expect(db.getWorkerDispatch(doneItemLiveDispatch.dispatchId)?.state).toBe('ready')
})
