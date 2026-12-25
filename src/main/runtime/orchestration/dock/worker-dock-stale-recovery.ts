import { WORKER_DOCK_UNKNOWN_MS } from '../../../../shared/orchestration/dock/worker-dock'
import { isStructuredWorkerHandle } from '../../../../shared/orchestration/workers/structured-worker-handle'
import {
  parseWorkerTerminalHostScope,
  readWorkerTerminalHostScope
} from '../../../../shared/orchestration/workers/worker-terminal-host-scope'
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
import { WORKER_AWAITING_AGENT_STAGE } from '../db/worker-dispatch/worker-awaiting-agent-stage'
import { releaseExitedWorkerTerminalInTransaction } from '../db/worker-terminal/worker-terminal-release'
import {
  holdStructuredWorker,
  observeStructuredSession,
  resolveStructuredWorkerIdentity
} from '../terminal-authority/structured-sessions/structured-worker-authority'
import { structuredWorkerSessionForgotten } from '../terminal-authority/structured-sessions/structured-worker-session-forgotten'
import { chatAssigneeSessionId, observeChatAssignee } from '../workers/lifecycle/chat-assignee'
import { bounceStoppedWorkerUnreadMail } from '../workers/reports/unread-worker-mail-bounce'
import { settleRestartCutStart } from '../workers/turn-stops/awaiting-worker-start-report'

export const WORKER_DOCK_STALE_STOPPING_MS = 60_000
export const WORKER_DOCK_STALE_STARTING_MS = 10 * 60_000
export const WORKER_DOCK_REPROBE_INTERVAL_MS = 30_000

const UNSETTLED_WORKER_STATES = new Set([
  'starting',
  'ready',
  'stopping',
  'start_unknown',
  'stop_unknown'
])

export type WorkerDockProbeRuntime = Partial<
  Pick<
    OrcaRuntimeService,
    | 'getRuntimeId'
    | 'notifyMessageArrived'
    | 'ensureStructuredAgentSessionHost'
    | 'showTerminal'
    | 'resolveTerminalHandleByProcessIncarnation'
    | 'getTerminalHandleForPaneKey'
    | 'getTerminalPaneKey'
    | 'getTerminalProcessIncarnation'
    | 'getTerminalLivenessVerdict'
    | 'inspectTerminalProcessIncarnationLiveness'
    | 'knowsNonLocalTerminalHost'
    | 'getOrchestrationDispatchAuthority'
    | 'currentLocalStructuredSessionPresentation'
    | 'captureStructuredAgentSessionPresentation'
    | 'retireStructuredAgentSessionTabFromSnapshot'
    | 'removeCapturedStructuredSessionSavedTabs'
    | 'chatTabPersonOf'
    | 'chatTabPeople'
    | 'closeChatTabs'
  >
>

function isMissingTerminalHandleError(error: unknown): boolean {
  const reason = error instanceof Error ? error.message : String(error)
  return (
    !/disposed/i.test(reason) &&
    /handle_stale|stale handle|not found|no such terminal/i.test(reason)
  )
}

export function isWorkerDockRowOwnerStoppable(workerState: string, workerStage?: string): boolean {
  return (
    workerState === 'ready' ||
    workerState === 'start_unknown' ||
    workerState === 'stop_unknown' ||
    (workerState === 'starting' &&
      (workerStage === undefined || workerStage === WORKER_AWAITING_AGENT_STAGE))
  )
}

export function hasUnsettledWorkerDockDispatch(db: OrchestrationDb, source: string): boolean {
  const sql = `SELECT 1 FROM worker_dock_facts INDEXED BY worker_dock_source_state
    WHERE source = ? AND state IN ('starting', 'ready', 'stopping', 'start_unknown', 'stop_unknown') LIMIT 1`
  return db.db.prepare(sql).get(source) !== undefined
}

function resolveHostScopeForExitProof(
  runtime: WorkerDockProbeRuntime,
  hostScopeRaw: string | null
): string | null {
  const read = readWorkerTerminalHostScope(hostScopeRaw)
  if (read.kind === 'local') {
    return read.scope ? hostScopeRaw : '{"kind":"local","hostId":"local"}'
  }
  if (read.kind === 'absent' && !runtime.knowsNonLocalTerminalHost?.()) {
    return '{"kind":"local","hostId":"local"}'
  }
  return hostScopeRaw
}

export async function probeLocalDockWorkerProvenExited(
  runtime: WorkerDockProbeRuntime,
  db: OrchestrationDb,
  dispatchId: string
): Promise<boolean> {
  if (db.getFederatedDispatch(dispatchId)) {
    return false
  }
  const worker = db.getWorkerDispatch(dispatchId)
  const dispatch = db.getDispatchContextById(dispatchId)
  if (!worker || !dispatch) {
    return false
  }
  if (!UNSETTLED_WORKER_STATES.has(worker.state)) {
    return true
  }
  const resource = db.getWorkerTerminalResourceByOwner(dispatchId)
  const handle =
    worker.agent_terminal_handle ?? dispatch.assignee_handle ?? resource?.terminal_handle ?? null
  const incarnation = resource?.process_incarnation ?? dispatch.process_incarnation ?? null
  const hostScopeRaw = resolveHostScopeForExitProof(
    runtime,
    resource?.host_scope ?? dispatch.host_scope ?? null
  )
  const runtimeId = typeof runtime.getRuntimeId === 'function' ? runtime.getRuntimeId() : null
  const sameRuntimeStarting =
    worker.state === 'starting' &&
    !(runtimeId !== null && Boolean(worker.runtime_epoch) && worker.runtime_epoch !== runtimeId)
  if (!handle) {
    if (!resource && !incarnation) {
      return !sameRuntimeStarting
    }
    if (incarnation && typeof runtime.inspectTerminalProcessIncarnationLiveness === 'function') {
      return (
        (await runtime.inspectTerminalProcessIncarnationLiveness(incarnation, hostScopeRaw)) ===
        'exited'
      )
    }
    return false
  }
  const chat = chatAssigneeSessionId(handle)
  if (chat) {
    if (typeof runtime.ensureStructuredAgentSessionHost === 'function') {
      try {
        await runtime.ensureStructuredAgentSessionHost()
      } catch {
        return false
      }
    }
    return observeChatAssignee(chat, db).status === 'exited'
  }
  if (isStructuredWorkerHandle(handle)) {
    if (typeof runtime.ensureStructuredAgentSessionHost === 'function') {
      try {
        await runtime.ensureStructuredAgentSessionHost()
      } catch {
        return false
      }
    }
    if (incarnation && (await structuredWorkerSessionForgotten(incarnation))) {
      return true
    }
    const structured = resolveStructuredWorkerIdentity(handle, db)
    if (!structured) {
      return false
    }
    const exact = db.isDispatchProcessCurrent({
      dispatchId,
      paneKey: structured.paneKey,
      processIncarnation: structured.processIncarnation
    })
    if (!exact) {
      return false
    }
    const hold = holdStructuredWorker(structured, db)
    if (hold.kind !== 'not-held') {
      return false
    }
    return observeStructuredSession(hold.running.sessionId).status === 'exited'
  }
  if (
    typeof runtime.showTerminal !== 'function' ||
    typeof runtime.resolveTerminalHandleByProcessIncarnation !== 'function' ||
    typeof runtime.getTerminalPaneKey !== 'function' ||
    typeof runtime.getTerminalProcessIncarnation !== 'function'
  ) {
    return false
  }
  let effectiveHandle = handle
  let terminal: Awaited<ReturnType<OrcaRuntimeService['showTerminal']>> | null = null
  let nonMissingShowError = false
  try {
    terminal = await runtime.showTerminal(effectiveHandle)
  } catch (error) {
    if (!isMissingTerminalHandleError(error)) {
      nonMissingShowError = true
    }
  }
  if (!terminal && incarnation) {
    const reminted = runtime.resolveTerminalHandleByProcessIncarnation(incarnation, hostScopeRaw)
    if (reminted) {
      try {
        const remintedTerminal = await runtime.showTerminal(reminted)
        if (remintedTerminal) {
          effectiveHandle = reminted
          terminal = remintedTerminal
          nonMissingShowError = false
        }
      } catch (error) {
        if (!isMissingTerminalHandleError(error)) {
          nonMissingShowError = true
        }
      }
    }
  }
  const persistedHostScope = parseWorkerTerminalHostScope(hostScopeRaw)
  const currentHostScope =
    runtime.getOrchestrationDispatchAuthority?.(effectiveHandle)?.hostScope ?? null
  const isSshScope = persistedHostScope?.kind === 'ssh' || currentHostScope?.kind === 'ssh'
  if (!terminal) {
    if (incarnation) {
      if (typeof runtime.inspectTerminalProcessIncarnationLiveness === 'function') {
        return (
          (await runtime.inspectTerminalProcessIncarnationLiveness(incarnation, hostScopeRaw)) ===
          'exited'
        )
      }
      return !nonMissingShowError && !isSshScope
    }
    if (nonMissingShowError || isSshScope || resource) {
      return false
    }
    return !(
      dispatch.assignee_pane_key &&
      runtime.getTerminalHandleForPaneKey?.(dispatch.assignee_pane_key)
    )
  }
  const hasBoundIdentity = Boolean(dispatch.assignee_pane_key && dispatch.process_incarnation)
  const exact = hasBoundIdentity
    ? db.isDispatchProcessCurrent({
        dispatchId,
        paneKey: runtime.getTerminalPaneKey(effectiveHandle),
        processIncarnation: runtime.getTerminalProcessIncarnation(effectiveHandle)
      })
    : worker.state === 'starting' && (!resource || resource.terminal_handle === effectiveHandle)
  if (!exact) {
    if (!incarnation) {
      return false
    }
    if (typeof runtime.inspectTerminalProcessIncarnationLiveness === 'function') {
      return (
        (await runtime.inspectTerminalProcessIncarnationLiveness(incarnation, hostScopeRaw)) ===
        'exited'
      )
    }
    if (!isSshScope) {
      return runtime.resolveTerminalHandleByProcessIncarnation(incarnation, hostScopeRaw) === null
    }
    return false
  }
  const verdict = runtime.getTerminalLivenessVerdict?.(effectiveHandle) ?? null
  if (verdict?.status === 'live' || verdict?.status === 'unverifiable') {
    return false
  }
  if (verdict) {
    return true
  }
  if (isSshScope) {
    return false
  }
  if (terminal.verdict === 'live' || terminal.verdict === 'unverifiable') {
    return false
  }
  return terminal.verdict === 'exited' || (!terminal.verdict && terminal.connected === false)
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

function readStaleDockCandidates(db: OrchestrationDb, source: string): StaleDockCandidate[] {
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
  return rawRows.flatMap((row) =>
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
}

function staleWindowForState(state: string): number | null {
  return state === 'starting'
    ? WORKER_DOCK_STALE_STARTING_MS
    : state === 'stopping'
      ? WORKER_DOCK_STALE_STOPPING_MS
      : state === 'start_unknown' || state === 'stop_unknown'
        ? WORKER_DOCK_UNKNOWN_MS
        : null
}

function isCandidateTerminal(row: StaleDockCandidate): boolean {
  return (
    (row.dispatch_status !== 'pending' && row.dispatch_status !== 'dispatched') ||
    row.task_status === 'completed' ||
    row.task_status === 'failed'
  )
}

export function peekNextStaleWorkerDockCheckAt(
  db: OrchestrationDb,
  source: string,
  runtimeId: string | null,
  now = Date.now()
): { dueNow: boolean; nextCheckAt?: number } {
  if (db.db.isTransaction) {
    return { dueNow: false }
  }
  let dueNow = false
  let nextCheckAt: number | undefined
  for (const row of readStaleDockCandidates(db, source)) {
    if (isCandidateTerminal(row)) {
      dueNow = true
      continue
    }
    const windowMs = staleWindowForState(row.state)
    if (windowMs === null) {
      continue
    }
    if (
      (row.state === 'starting' || row.state === 'stopping') &&
      runtimeId !== null &&
      row.runtime_epoch &&
      row.runtime_epoch !== runtimeId
    ) {
      dueNow = true
      continue
    }
    const deadline = (row.changed_at ?? now) + windowMs
    if (deadline <= now) {
      dueNow = true
    } else {
      nextCheckAt = Math.min(nextCheckAt ?? deadline, deadline)
    }
  }
  return { dueNow, ...(nextCheckAt !== undefined ? { nextCheckAt } : {}) }
}

export async function reconcileStaleWorkerDockDispatches(
  db: OrchestrationDb,
  source: string,
  runtime: WorkerDockProbeRuntime,
  now = Date.now()
): Promise<{ nextCheckAt?: number }> {
  if (db.db.isTransaction) {
    return {}
  }
  const runtimeId = typeof runtime.getRuntimeId === 'function' ? runtime.getRuntimeId() : null
  const getRuntimeId =
    typeof runtime.getRuntimeId === 'function' ? runtime.getRuntimeId.bind(runtime) : null
  const notifyMessageArrived =
    typeof runtime.notifyMessageArrived === 'function'
      ? runtime.notifyMessageArrived.bind(runtime)
      : null
  const notify = notifyMessageArrived ? { notifyMessageArrived } : undefined
  let nextCheckAt: number | undefined
  const scheduleAt = (target: number): void => {
    nextCheckAt = Math.min(nextCheckAt ?? target, target)
  }
  const settleIfExited = async (dispatchId: string): Promise<void> => {
    if (await probeLocalDockWorkerProvenExited(runtime, db, dispatchId)) {
      forceSettleLocalDockWorkerInDb(db, dispatchId, notify)
    } else {
      scheduleAt(now + WORKER_DOCK_REPROBE_INTERVAL_MS)
    }
  }
  for (const row of readStaleDockCandidates(db, source)) {
    if (isCandidateTerminal(row)) {
      await settleIfExited(row.dispatch_id)
      continue
    }
    const strandedAcrossRestart =
      runtimeId !== null && Boolean(row.runtime_epoch) && row.runtime_epoch !== runtimeId
    if (row.state === 'starting' && strandedAcrossRestart && getRuntimeId && notifyMessageArrived) {
      settleRestartCutStart(db, row.dispatch_id, { ...runtime, getRuntimeId, notifyMessageArrived })
      if (UNSETTLED_WORKER_STATES.has(db.getWorkerDispatch(row.dispatch_id)?.state ?? '')) {
        await settleIfExited(row.dispatch_id)
      }
      continue
    }
    const windowMs = staleWindowForState(row.state)
    if (windowMs === null) {
      continue
    }
    const deadline = (row.changed_at ?? now) + windowMs
    if ((row.state === 'stopping' && strandedAcrossRestart) || deadline <= now) {
      await settleIfExited(row.dispatch_id)
    } else {
      scheduleAt(deadline)
    }
  }
  return nextCheckAt !== undefined ? { nextCheckAt } : {}
}
