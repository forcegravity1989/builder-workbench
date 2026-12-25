import type { OrcaRuntimeService } from '../../orca-runtime'
import {
  beginLifecycleWriteTransaction,
  commitLifecycleWriteTransaction,
  rollbackLifecycleWriteTransaction,
  transitionLifecycleWithDb
} from '../db/lifecycle-transition'
import type { OrchestrationDb } from '../db/orchestration-db'
import { reconcileTaskAfterDispatchInterruption } from '../db/dispatch-context/task-dispatch-reconciliation'
import { markUnreadFollowUpMail } from '../db/dispatch-context/worker-follow-up-lineage'
import { releaseExitedWorkerTerminalInTransaction } from '../db/worker-terminal/worker-terminal-release'
import { settleRestartCutStart } from '../workers/turn-stops/awaiting-worker-start-report'
import { bounceStoppedWorkerUnreadMail } from '../workers/reports/unread-worker-mail-bounce'

export const WORKER_DOCK_STALE_STOPPING_MS = 60_000
export const WORKER_DOCK_STALE_STARTING_MS = 10 * 60_000

const UNSETTLED_WORKER_STATES = new Set([
  'starting',
  'ready',
  'stopping',
  'start_unknown',
  'stop_unknown'
])

export function isWorkerDockRowOwnerStoppable(workerState: string): boolean {
  return (
    workerState === 'starting' ||
    workerState === 'ready' ||
    workerState === 'start_unknown' ||
    workerState === 'stop_unknown'
  )
}

export function forceSettleLocalDockWorkerInDb(
  db: OrchestrationDb,
  dispatchId: string,
  runtime?: Pick<OrcaRuntimeService, 'notifyMessageArrived'>
): { settled: boolean; state: string } {
  if (db.getFederatedDispatch(dispatchId)) {
    return { settled: false, state: db.getWorkerDispatch(dispatchId)?.state ?? 'unknown' }
  }
  const transaction = beginLifecycleWriteTransaction(db.db, 'force_settle_dock_worker')
  let changed = false
  try {
    const worker = db.getWorkerDispatch(dispatchId)
    const dispatch = db.getDispatchContextById(dispatchId)
    if (!worker || !dispatch || !UNSETTLED_WORKER_STATES.has(worker.state)) {
      commitLifecycleWriteTransaction(db.db, transaction)
      return {
        settled: Boolean(worker && !UNSETTLED_WORKER_STATES.has(worker.state)),
        state: worker?.state ?? 'stopped'
      }
    }
    const nowIso = new Date().toISOString()
    if (worker.state === 'ready') {
      transitionLifecycleWithDb(db.db, {
        entity: 'worker',
        id: dispatchId,
        from: 'ready',
        to: 'stopping',
        projection: {
          stage: 'stop_requested',
          updated_at: nowIso
        }
      })
    }
    const currentWorker = db.getWorkerDispatch(dispatchId)
    if (currentWorker && UNSETTLED_WORKER_STATES.has(currentWorker.state)) {
      transitionLifecycleWithDb(db.db, {
        entity: 'worker',
        id: dispatchId,
        from: currentWorker.state,
        to: 'stopped',
        projection: {
          stage: 'process_stopped',
          updated_at: nowIso
        }
      })
      changed = true
    }
    if (dispatch.status === 'pending' || dispatch.status === 'dispatched') {
      transitionLifecycleWithDb(db.db, {
        entity: 'dispatch',
        id: dispatchId,
        from: dispatch.status,
        to: 'failed',
        projection: {
          completed_at: dispatch.completed_at ?? nowIso,
          last_failure: dispatch.last_failure ?? 'stopped',
          capability_revoked_at: dispatch.capability_revoked_at ?? nowIso
        }
      })
      changed = true
    }
    reconcileTaskAfterDispatchInterruption(db, dispatch.task_id, dispatchId)
    db.closeQuestionsForDispatch(dispatchId)
    markUnreadFollowUpMail(db, dispatchId)
    releaseExitedWorkerTerminalInTransaction(db, dispatchId)
    commitLifecycleWriteTransaction(db.db, transaction)
  } catch (error) {
    rollbackLifecycleWriteTransaction(db.db, transaction)
    throw error
  }
  if (changed && typeof runtime?.notifyMessageArrived === 'function') {
    bounceStoppedWorkerUnreadMail(runtime, db, dispatchId)
    runtime.notifyMessageArrived(`dispatch:${dispatchId}`, 'status')
  }
  return { settled: true, state: db.getWorkerDispatch(dispatchId)?.state ?? 'stopped' }
}

type StaleDockCandidate = {
  dispatch_id: string
  state: string
  changed_at: number | null
  runtime_epoch: string | null
  dispatch_status: string
  task_status: string
}

export function reconcileStaleWorkerDockDispatches(
  db: OrchestrationDb,
  source: string,
  runtime: Partial<
    Pick<
      OrcaRuntimeService,
      | 'getRuntimeId'
      | 'notifyMessageArrived'
      | 'ensureStructuredAgentSessionHost'
      | 'currentLocalStructuredSessionPresentation'
      | 'captureStructuredAgentSessionPresentation'
      | 'retireStructuredAgentSessionTabFromSnapshot'
      | 'removeCapturedStructuredSessionSavedTabs'
      | 'chatTabPersonOf'
      | 'chatTabPeople'
      | 'closeChatTabs'
    >
  >,
  now = Date.now()
): { nextCheckAt?: number } {
  if (db.db.isTransaction) {
    return {}
  }
  const runtimeId = typeof runtime.getRuntimeId === 'function' ? runtime.getRuntimeId() : null
  const rawRows = db.db
    .prepare(
      `SELECT f.dispatch_id, f.state, f.changed_at, w.runtime_epoch,
              d.status AS dispatch_status, t.status AS task_status
       FROM worker_dock_facts f INDEXED BY worker_dock_source_state
       JOIN worker_dispatches w ON w.dispatch_id = f.dispatch_id
       JOIN dispatch_contexts d ON d.id = f.dispatch_id
       JOIN tasks t ON t.id = d.task_id
       WHERE f.source = ?
         AND f.state IN ('starting', 'ready', 'stopping', 'start_unknown', 'stop_unknown')
         AND NOT EXISTS (SELECT 1 FROM federated_dispatches remote WHERE remote.dispatch_id = f.dispatch_id)`
    )
    .all(source)
  const rows: StaleDockCandidate[] = rawRows.flatMap((row) =>
    typeof row.dispatch_id === 'string' &&
    typeof row.state === 'string' &&
    typeof row.dispatch_status === 'string' &&
    typeof row.task_status === 'string'
      ? [
          {
            dispatch_id: row.dispatch_id,
            state: row.state,
            changed_at: typeof row.changed_at === 'number' ? row.changed_at : null,
            runtime_epoch: typeof row.runtime_epoch === 'string' ? row.runtime_epoch : null,
            dispatch_status: row.dispatch_status,
            task_status: row.task_status
          }
        ]
      : []
  )

  const getRuntimeId =
    typeof runtime.getRuntimeId === 'function' ? runtime.getRuntimeId.bind(runtime) : null
  const notifyMessageArrived =
    typeof runtime.notifyMessageArrived === 'function'
      ? runtime.notifyMessageArrived.bind(runtime)
      : null
  const notify = notifyMessageArrived ? { notifyMessageArrived } : undefined
  let nextCheckAt: number | undefined
  for (const row of rows) {
    const dispatchTerminal =
      row.dispatch_status !== 'pending' && row.dispatch_status !== 'dispatched'
    const taskTerminal = row.task_status === 'completed' || row.task_status === 'failed'
    if (dispatchTerminal || taskTerminal) {
      forceSettleLocalDockWorkerInDb(db, row.dispatch_id, notify)
      continue
    }
    if (row.state === 'starting') {
      if (
        runtimeId !== null &&
        row.runtime_epoch &&
        row.runtime_epoch !== runtimeId &&
        getRuntimeId &&
        notifyMessageArrived
      ) {
        settleRestartCutStart(db, row.dispatch_id, {
          ...runtime,
          getRuntimeId,
          notifyMessageArrived
        })
        if (UNSETTLED_WORKER_STATES.has(db.getWorkerDispatch(row.dispatch_id)?.state ?? '')) {
          forceSettleLocalDockWorkerInDb(db, row.dispatch_id, notify)
        }
        continue
      }
      const deadline = (row.changed_at ?? now) + WORKER_DOCK_STALE_STARTING_MS
      if (deadline <= now) {
        forceSettleLocalDockWorkerInDb(db, row.dispatch_id, notify)
      } else {
        nextCheckAt = Math.min(nextCheckAt ?? deadline, deadline)
      }
      continue
    }
    if (row.state === 'stopping') {
      if (runtimeId !== null && row.runtime_epoch && row.runtime_epoch !== runtimeId) {
        forceSettleLocalDockWorkerInDb(db, row.dispatch_id, notify)
        continue
      }
      const deadline = (row.changed_at ?? now) + WORKER_DOCK_STALE_STOPPING_MS
      if (deadline <= now) {
        forceSettleLocalDockWorkerInDb(db, row.dispatch_id, notify)
      } else {
        nextCheckAt = Math.min(nextCheckAt ?? deadline, deadline)
      }
    }
  }
  return nextCheckAt !== undefined ? { nextCheckAt } : {}
}
