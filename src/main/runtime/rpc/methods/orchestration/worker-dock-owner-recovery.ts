import type { WorkerStopReceipt } from '../../../../../shared/orchestration/workers/orchestration-worker-stop-receipt'
import { describeUnconfirmedAgentStop } from '../../../../../shared/terminal/pty/lifecycle/pty-liveness-verdict'
import type { OrcaRuntimeService } from '../../../orca-runtime'
import { reconcileTaskAfterDispatchInterruption } from '../../../orchestration/db/dispatch-context/task-dispatch-reconciliation'
import { transitionLifecycleWithDb } from '../../../orchestration/db/lifecycle-transition'
import type { OrchestrationDb } from '../../../orchestration/db/orchestration-db'
import {
  isWorkerAwaitingAgent,
  isWorkerStoppable
} from '../../../orchestration/db/worker-dispatch/worker-awaiting-agent-stage'
import { isStopStrandedByAnotherRuntime } from '../../../orchestration/db/worker-dispatch/worker-dispatch-stop'
import { refuseStopWhileKeptOpen } from '../../../orchestration/db/worker-terminal/worker-terminal-user-keep'
import {
  forceSettleLocalDockWorkerInDb,
  probeLocalDockWorkerProvenExited
} from '../../../orchestration/dock/worker-dock-stale-recovery'
import { OrchestrationError } from '../../../orchestration/orchestration-error'
import { chatAssigneeSessionId } from '../../../orchestration/workers/lifecycle/chat-assignee'
import { bounceStoppedWorkerUnreadMail } from '../../../orchestration/workers/reports/unread-worker-mail-bounce'
import { settleRestartCutStart } from '../../../orchestration/workers/turn-stops/awaiting-worker-start-report'
import {
  resolveStructuredWorkerForDispatch,
  stopStructuredWorker
} from './structured-workers/orchestration-structured-worker-lifecycle'
import { inspectWorkerTerminal } from './worker/observation/worker-observation'
import { closeStoppedWorkerTerminals } from './worker/release/worker-bound-terminal-close'
import { cancelWorkerStartWait } from './worker/start/readiness/worker-start-waits'
import type { StopMutation } from './worker/stop/single-worker-stop'
import { unknownReceipt } from './worker/stop/structured-worker-dispatch-stop'
import { archiveWorkerOutputBeforeStop } from './worker/stop/worker-stop-archive'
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

function beginDockRetryOrEarlyStop(
  db: OrchestrationDb,
  dispatchId: string,
  runtimeEpoch: string
):
  | { state: 'already_settled'; workerState: string }
  | { state: 'stopping' | 'stop_unknown'; wasEarlyStarting: boolean } {
  db.db.exec('BEGIN IMMEDIATE')
  try {
    const dispatch = db.getDispatchContextById(dispatchId)
    const worker = db.getWorkerDispatch(dispatchId)
    if (!dispatch) {
      throw new OrchestrationError('dispatch_not_found', `Dispatch ${dispatchId} was not found.`)
    }
    if (!worker || SETTLED_STATES.has(worker.state)) {
      db.db.exec('COMMIT')
      return { state: 'already_settled', workerState: worker?.state ?? 'stopped' }
    }
    refuseStopWhileKeptOpen(db, dispatchId)
    const wasEarlyStarting = worker.state === 'starting'
    const nextState = worker.state === 'stop_unknown' ? 'stop_unknown' : 'stopping'
    if (worker.state !== 'stopping' && worker.state !== 'stop_unknown') {
      const nowIso = new Date().toISOString()
      transitionLifecycleWithDb(db.db, {
        entity: 'worker',
        id: dispatchId,
        from: worker.state,
        to: 'stopping',
        projection: {
          stage: 'stop_requested',
          runtime_epoch: runtimeEpoch,
          updated_at: nowIso
        }
      })
      transitionLifecycleWithDb(db.db, {
        entity: 'dispatch',
        id: dispatchId,
        from: dispatch.status,
        to: dispatch.status,
        projection: {
          capability_revoked_at: dispatch.capability_revoked_at ?? nowIso
        }
      })
      reconcileTaskAfterDispatchInterruption(db, dispatch.task_id, dispatchId)
      db.closeQuestionsForDispatch(dispatchId)
    }
    db.db.exec('COMMIT')
    return { state: nextState, wasEarlyStarting }
  } catch (error) {
    db.db.exec('ROLLBACK')
    throw error
  }
}

function recordDockStopUnknown(
  db: OrchestrationDb,
  dispatchId: string,
  reason: string
): { state: string; last_error: string | null } {
  const cur = db.getWorkerDispatch(dispatchId)
  if (cur?.state === 'stopping') {
    return db.markWorkerStopUnknown(dispatchId, reason)
  }
  if (cur?.state === 'stop_unknown') {
    transitionLifecycleWithDb(db.db, {
      entity: 'worker',
      id: dispatchId,
      from: 'stop_unknown',
      to: 'stop_unknown',
      projection: {
        stage: 'stop_outcome_unknown',
        last_error: reason,
        updated_at: new Date().toISOString()
      }
    })
    return db.getWorkerDispatch(dispatchId) ?? { state: 'stop_unknown', last_error: reason }
  }
  return { state: cur?.state ?? 'stop_unknown', last_error: reason }
}

function settledReceipt(
  dispatchId: string,
  state: string,
  alreadySettled = true
): WorkerStopReceipt {
  return { dispatchId, state, alreadySettled, processAction: 'none' }
}

async function settleProvenExitedDockWorker(
  runtime: OrcaRuntimeService,
  db: OrchestrationDb,
  dispatchId: string,
  mutation: StopMutation
): Promise<WorkerStopReceipt> {
  const settled = forceSettleLocalDockWorkerInDb(db, dispatchId, runtime)
  await closeStoppedWorkerTerminals(runtime, db, dispatchId).catch(() => undefined)
  return withStoppedHelpers(
    runtime,
    dispatchId,
    mutation,
    settledReceipt(dispatchId, settled.state, false)
  )
}

function returnUnknownDockStop(
  runtime: OrcaRuntimeService,
  db: OrchestrationDb,
  dispatchId: string,
  mutation: StopMutation,
  reason: string,
  processAction: string
): Promise<WorkerStopReceipt> {
  return withStoppedHelpers(
    runtime,
    dispatchId,
    mutation,
    unknownReceipt(dispatchId, recordDockStopUnknown(db, dispatchId, reason), processAction)
  )
}

function settleDockVerifiedStop(
  runtime: OrcaRuntimeService,
  db: OrchestrationDb,
  dispatchId: string
): string {
  const cur = db.getWorkerDispatch(dispatchId)
  if (!cur) {
    return 'stopped'
  }
  if (SETTLED_STATES.has(cur.state)) {
    return cur.state
  }
  if (cur.state === 'stopping') {
    db.settleWorkerStop(dispatchId)
    bounceStoppedWorkerUnreadMail(runtime, db, dispatchId)
    runtime.notifyMessageArrived(`dispatch:${dispatchId}`, 'status')
    return db.getWorkerDispatch(dispatchId)?.state ?? 'stopped'
  }
  return forceSettleLocalDockWorkerInDb(db, dispatchId, runtime).state
}

async function stopStoppingDockWorkerWithProof(
  runtime: OrcaRuntimeService,
  db: OrchestrationDb,
  dispatchId: string,
  mutation: StopMutation,
  wasEarlyStarting: boolean
): Promise<WorkerStopReceipt> {
  cancelWorkerStartWait(dispatchId)
  const unknown = (reason: string, action = 'none'): Promise<WorkerStopReceipt> =>
    returnUnknownDockStop(runtime, db, dispatchId, mutation, reason, action)
  const structured = resolveStructuredWorkerForDispatch(db, dispatchId)
  if (structured) {
    try {
      await runtime.ensureStructuredAgentSessionHost?.()
      const stop = await stopStructuredWorker(structured, runtime)
      if (!stop.stopped && stop.whenStartEnds) {
        void stop.whenStartEnds.then((stopped) => {
          if (stopped) {
            settleDockVerifiedStop(runtime, db, dispatchId)
          } else {
            recordDockStopUnknown(
              db,
              dispatchId,
              'Its agent was still starting when stopped; the start ended, but its exit was not proven.'
            )
            runtime.notifyMessageArrived(`dispatch:${dispatchId}`, 'status')
          }
        })
        return await withStoppedHelpers(runtime, dispatchId, mutation, {
          dispatchId,
          state: db.getWorkerDispatch(dispatchId)?.state ?? 'stopping',
          alreadySettled: false,
          processAction: 'closed_agent_terminal',
          ...(stop.reason ? { reason: stop.reason } : {})
        })
      }
      if (!stop.stopped) {
        return await unknown(
          stop.reason ?? 'The close was not proven.',
          stop.closeAttempted ? 'closed_agent_terminal' : 'none'
        )
      }
      const settledState = settleDockVerifiedStop(runtime, db, dispatchId)
      return await withStoppedHelpers(runtime, dispatchId, mutation, {
        dispatchId,
        state: settledState,
        alreadySettled: false,
        processAction: 'closed_agent_terminal',
        ...(stop.reason ? { reason: stop.reason } : {})
      })
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      const cur = db.getWorkerDispatch(dispatchId)
      return cur && SETTLED_STATES.has(cur.state)
        ? settledReceipt(dispatchId, cur.state)
        : unknown(reason, 'unknown')
    }
  }

  const worker = db.getWorkerDispatch(dispatchId)
  const dispatch = db.getDispatchContextById(dispatchId)
  const resource = db.getWorkerTerminalResourceByOwner(dispatchId)
  const handle =
    worker?.agent_terminal_handle ?? dispatch?.assignee_handle ?? resource?.terminal_handle ?? null

  if (await probeLocalDockWorkerProvenExited(runtime, db, dispatchId)) {
    const settledState = settleDockVerifiedStop(runtime, db, dispatchId)
    await closeStoppedWorkerTerminals(runtime, db, dispatchId).catch(() => undefined)
    return withStoppedHelpers(
      runtime,
      dispatchId,
      mutation,
      settledReceipt(dispatchId, settledState, false)
    )
  }

  if (!handle || chatAssigneeSessionId(handle)) {
    return unknown('The worker session is still active or could not be verified stopped.')
  }

  const observation = await inspectWorkerTerminal(runtime, db, dispatchId)
  if (db.getWorkerDispatch(dispatchId)?.state === 'stopped') {
    bounceStoppedWorkerUnreadMail(runtime, db, dispatchId)
    runtime.notifyMessageArrived(`dispatch:${dispatchId}`, 'status')
    return withStoppedHelpers(
      runtime,
      dispatchId,
      mutation,
      settledReceipt(dispatchId, 'stopped', false)
    )
  }
  const liveHandle = observation.terminalHandle ?? handle
  const awaitingCustody =
    wasEarlyStarting &&
    !dispatch?.process_incarnation &&
    resource?.ownership_state === 'owned' &&
    resource.terminal_handle === handle
  if (
    (!observation.exact && !awaitingCustody) ||
    (observation.status !== 'live' && observation.status !== 'unverifiable')
  ) {
    return unknown(`The recorded worker process is ${observation.status}; no terminal was closed.`)
  }
  if (!resource || resource.ownership_state !== 'owned') {
    return unknown(
      `The worker terminal is ${resource?.ownership_state ?? 'unproven'}; no terminal was closed.`
    )
  }
  if (worker) {
    archiveWorkerOutputBeforeStop({
      runtime,
      db,
      dispatchId,
      terminalHandle: liveHandle,
      attachedAt: worker.created_at
    })
  }
  const closed = await runtime
    .closeTerminal(liveHandle)
    .then((close) => ({ close }) as const)
    .catch(
      (error: unknown) =>
        ({ error: error instanceof Error ? error.message : String(error) }) as const
    )
  if (db.getWorkerDispatch(dispatchId)?.state !== 'stopped') {
    if ('error' in closed) {
      return unknown(closed.error, 'unknown')
    }
    if (!closed.close.ptyKilled) {
      return unknown(describeUnconfirmedAgentStop(closed.close), 'closed_agent_terminal')
    }
    settleDockVerifiedStop(runtime, db, dispatchId)
  } else {
    bounceStoppedWorkerUnreadMail(runtime, db, dispatchId)
    runtime.notifyMessageArrived(`dispatch:${dispatchId}`, 'status')
  }
  return withStoppedHelpers(runtime, dispatchId, mutation, {
    dispatchId,
    state: db.getWorkerDispatch(dispatchId)?.state ?? 'stopped',
    alreadySettled: false,
    processAction: 'closed_agent_terminal',
    ...('close' in closed ? { close: closed.close } : {})
  })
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
      return settledReceipt(dispatchId, before.state)
    }
    if (before?.state === 'starting' && !isWorkerAwaitingAgent(before)) {
      if (!(await probeLocalDockWorkerProvenExited(runtime, db, dispatchId))) {
        throw new OrchestrationError(
          'dispatch_inactive',
          `Dispatch ${dispatchId} cannot stop from ${before.state}.`
        )
      }
      return settleProvenExitedDockWorker(runtime, db, dispatchId, mutation)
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
        const afterAttempt = db.getWorkerDispatch(dispatchId)
        const recordedHandle =
          afterAttempt?.agent_terminal_handle ??
          db.getDispatchContextById(dispatchId)?.assignee_handle ??
          db.getWorkerTerminalResourceByOwner(dispatchId)?.terminal_handle ??
          null
        const closeFailedOrUnconfirmed =
          receipt.processAction === 'closed_agent_terminal' ||
          (receipt.processAction === 'unknown' && recordedHandle !== null) ||
          resolveStructuredWorkerForDispatch(db, dispatchId) !== null
        if (
          closeFailedOrUnconfirmed ||
          !(await probeLocalDockWorkerProvenExited(runtime, db, dispatchId))
        ) {
          return receipt
        }
        return await settleProvenExitedDockWorker(runtime, db, dispatchId, mutation)
      } catch (error) {
        if (error instanceof OrchestrationError) {
          if (error.code !== 'dispatch_inactive') {
            throw error
          }
        } else {
          const cur = db.getWorkerDispatch(dispatchId)
          if (cur?.state === 'stopping') {
            const reason = error instanceof Error ? error.message : String(error)
            const unknown = db.markWorkerStopUnknown(dispatchId, reason)
            return withStoppedHelpers(
              runtime,
              dispatchId,
              mutation,
              unknownReceipt(dispatchId, unknown, 'unknown')
            )
          }
          throw error
        }
      }
    }

    const begun = beginDockRetryOrEarlyStop(
      db,
      dispatchId,
      runtimeId ?? before?.runtime_epoch ?? 'local'
    )
    if (begun.state === 'already_settled') {
      return settledReceipt(dispatchId, begun.workerState)
    }
    return stopStoppingDockWorkerWithProof(
      runtime,
      db,
      dispatchId,
      mutation,
      begun.wasEarlyStarting
    )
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
  const originRows = db.db
    .prepare(
      `SELECT d.id FROM dispatch_contexts d JOIN worker_dispatches w ON w.dispatch_id = d.id
       WHERE d.origin_ref = ? AND w.state IN ('starting', 'ready', 'stopping', 'start_unknown', 'stop_unknown')`
    )
    .all(`bot-item:${itemUid}`)
  const ids = new Set(originRows.flatMap((row) => (typeof row.id === 'string' ? [row.id] : [])))
  const links = await (
    await runtime.botItems?.existingStore?.().catch(() => null)
  )
    ?.links(itemUid)
    .catch(() => [])
  for (const link of links ?? []) {
    if (link.kind === 'dispatch') {
      ids.add(link.ref)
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
    if (await probeLocalDockWorkerProvenExited(runtime, db, dispatchId)) {
      forceSettleLocalDockWorkerInDb(db, dispatchId, runtime)
      await closeStoppedWorkerTerminals(runtime, db, dispatchId).catch(() => undefined)
    }
  }
}
