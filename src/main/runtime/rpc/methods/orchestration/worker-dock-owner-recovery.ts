import type { WorkerStopReceipt } from '../../../../../shared/orchestration/workers/orchestration-worker-stop-receipt'
import type { OrcaRuntimeService } from '../../../orca-runtime'
import { isWorkerStoppable } from '../../../orchestration/db/worker-dispatch/worker-awaiting-agent-stage'
import { isStopStrandedByAnotherRuntime } from '../../../orchestration/db/worker-dispatch/worker-dispatch-stop'
import { forceSettleLocalDockWorkerInDb } from '../../../orchestration/dock/worker-dock-stale-recovery'
import { OrchestrationError } from '../../../orchestration/orchestration-error'
import { settleRestartCutStart } from '../../../orchestration/workers/turn-stops/awaiting-worker-start-report'
import {
  resolveStructuredWorkerForDispatch,
  stopStructuredWorker
} from './structured-workers/orchestration-structured-worker-lifecycle'
import { inspectWorkerTerminal } from './worker/observation/worker-observation'
import { closeStoppedWorkerTerminals } from './worker/release/worker-bound-terminal-close'
import { cancelWorkerStartWait } from './worker/start/readiness/worker-start-waits'
import type { StopMutation } from './worker/stop/single-worker-stop'
import { stopWorkerAndHelpers, withStoppedHelpers } from './worker/worker-stop'

const SETTLED_STATES = new Set(['succeeded', 'failed', 'stopped', 'abandoned'])
const activeOwnerDockStopByRuntime = new WeakMap<
  OrcaRuntimeService,
  Map<string, Promise<WorkerStopReceipt>>
>()

function dedupeOwnerDockStop(
  runtime: OrcaRuntimeService,
  dispatchId: string,
  stop: () => Promise<WorkerStopReceipt>
): Promise<WorkerStopReceipt> {
  let active = activeOwnerDockStopByRuntime.get(runtime)
  if (!active) {
    active = new Map()
    activeOwnerDockStopByRuntime.set(runtime, active)
  }
  const inFlight = active.get(dispatchId)
  if (inFlight) {
    return inFlight
  }
  const started = stop().finally(() => {
    if (active.get(dispatchId) === started) {
      active.delete(dispatchId)
    }
  })
  active.set(dispatchId, started)
  return started
}

export function stopWorkerFromOwnerDock(
  runtime: OrcaRuntimeService,
  dispatchId: string,
  mutation: StopMutation
): Promise<WorkerStopReceipt> {
  return dedupeOwnerDockStop(runtime, dispatchId, async () => {
    const db = runtime.getOrchestrationDb()
    const runtimeId = typeof runtime.getRuntimeId === 'function' ? runtime.getRuntimeId() : null
    if (runtimeId !== null && typeof runtime.notifyMessageArrived === 'function') {
      settleRestartCutStart(db, dispatchId, runtime)
    }
    const before = db.getWorkerDispatch(dispatchId)
    if (before && SETTLED_STATES.has(before.state)) {
      return {
        dispatchId,
        state: before.state,
        alreadySettled: true,
        processAction: 'none'
      }
    }
    if (
      !before ||
      before.state === 'stopping' ||
      isWorkerStoppable(before) ||
      (runtimeId !== null && isStopStrandedByAnotherRuntime(before, runtimeId))
    ) {
      try {
        const receipt = await stopWorkerAndHelpers(runtime, dispatchId, mutation)
        if (receipt.state !== 'stop_unknown') {
          return receipt
        }
      } catch (error) {
        if (!(error instanceof OrchestrationError && error.code === 'dispatch_inactive')) {
          throw error
        }
      }
    }

    cancelWorkerStartWait(dispatchId)
    const structured = resolveStructuredWorkerForDispatch(db, dispatchId)
    if (structured) {
      if (typeof runtime.ensureStructuredAgentSessionHost === 'function') {
        await runtime.ensureStructuredAgentSessionHost().catch(() => undefined)
      }
      await stopStructuredWorker(structured, runtime).catch(() => undefined)
    } else {
      const handle =
        db.getWorkerDispatch(dispatchId)?.agent_terminal_handle ??
        db.getDispatchContextById(dispatchId)?.assignee_handle
      const resource = db.getWorkerTerminalResourceByOwner(dispatchId)
      if (
        handle &&
        resource?.ownership_state === 'owned' &&
        typeof runtime.closeTerminal === 'function'
      ) {
        await runtime.closeTerminal(handle).catch(() => undefined)
      }
    }
    const settled = forceSettleLocalDockWorkerInDb(db, dispatchId, runtime)
    await closeStoppedWorkerTerminals(runtime, db, dispatchId).catch(() => undefined)
    return withStoppedHelpers(runtime, dispatchId, mutation, {
      dispatchId,
      state: settled.state,
      alreadySettled: false,
      processAction: 'none'
    })
  })
}

export async function settleDispatchesForClosedBotItem(
  runtime: OrcaRuntimeService,
  itemUid: string,
  closedAs: 'done' | 'canceled'
): Promise<void> {
  const db = runtime.getExistingOrchestrationDb
    ? runtime.getExistingOrchestrationDb()
    : runtime.getOrchestrationDb()
  if (!db) {
    return
  }
  const ids = new Set<string>()
  const originRows = db.db
    .prepare(
      `SELECT d.id FROM dispatch_contexts d
       JOIN worker_dispatches w ON w.dispatch_id = d.id
       WHERE d.origin_ref = ?
         AND w.state IN ('starting', 'ready', 'stopping', 'start_unknown', 'stop_unknown')`
    )
    .all(`bot-item:${itemUid}`)
  for (const row of originRows) {
    if (typeof row.id === 'string') {
      ids.add(row.id)
    }
  }
  const itemsStore = await runtime.botItems?.existingStore?.().catch(() => null)
  if (itemsStore) {
    const links = await itemsStore.links(itemUid).catch(() => [])
    for (const link of links) {
      if (link.kind === 'dispatch') {
        ids.add(link.ref)
      }
    }
  }
  for (const dispatchId of ids) {
    if (db.getFederatedDispatch(dispatchId)) {
      continue
    }
    const worker = db.getWorkerDispatch(dispatchId)
    if (!worker || SETTLED_STATES.has(worker.state)) {
      continue
    }
    if (closedAs === 'canceled') {
      await stopWorkerFromOwnerDock(runtime, dispatchId, undefined).catch(() => undefined)
      continue
    }
    if (worker.state === 'start_unknown' || worker.state === 'stop_unknown') {
      forceSettleLocalDockWorkerInDb(db, dispatchId, runtime)
      continue
    }
    if (worker.state === 'ready') {
      const observed = await inspectWorkerTerminal(runtime, db, dispatchId).catch(() => null)
      if (
        observed &&
        (observed.status === 'exited' ||
          observed.status === 'missing' ||
          observed.status === 'unattached')
      ) {
        forceSettleLocalDockWorkerInDb(db, dispatchId, runtime)
      }
    }
  }
}
