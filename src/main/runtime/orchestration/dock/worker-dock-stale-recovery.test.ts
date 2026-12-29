import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { AgentSessionRecord } from '../../../../shared/agent-session/lifecycle/agent-session-record'
import { WORKER_DOCK_UNKNOWN_MS } from '../../../../shared/orchestration/dock/worker-dock'
import { STRUCTURED_WORKER_HANDLE_PREFIX } from '../../../../shared/orchestration/workers/structured-worker-handle'
import type { AgentSessionJournal } from '../../../native-chat/agent-session-journal/journal-store'
import { conversationCommandBlocked } from '../../../native-chat/agent-session-wire/operations/structured-conversation-command-admission'
import { readSessionUnsettledWorkerDockDispatches } from '../../agent-session/installation/runtime-structured-agent-session-bootstrap'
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
  isWorkerDockRowOwnerStoppable,
  probeLocalDockWorkerProvenExited,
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
  vi.useRealTimers()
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

async function checkClearBlocked(targetDb: OrchestrationDb = db) {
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
      hasUnsettledWorkerDockDispatches: (sid) => hasUnsettledWorkerDockDispatch(targetDb, sid),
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

function createTerminalDispatch(
  terminals: Map<string, TerminalMockState>,
  handle: string,
  closeMode: TerminalMockState['closeMode'],
  options?: {
    originRef?: string
    state?: 'starting' | 'ready'
    verdict?: TerminalMockState['verdict']
  }
) {
  const paneKey = `pane_${handle}`
  const processIncarnation = `inc_${handle}`
  terminals.set(handle, {
    paneKey,
    processIncarnation,
    verdict: options?.verdict ?? 'live',
    closeMode
  })
  return createDockDispatch({
    originRef: options?.originRef,
    terminalHandle: handle,
    paneKey,
    processIncarnation,
    state: options?.state
  })
}

it('retains stop_unknown visibility, terminal ownership, and /clear blocking when close throws, ptyKilled is false, or structured stop fails, and settles only once exit or kill is proven', async () => {
  const terminals = new Map<string, TerminalMockState>()
  const closeThrows = createTerminalDispatch(terminals, 'term_throw', 'throw', { state: 'ready' })
  const ptyNotKilled = createTerminalDispatch(terminals, 'term_not_killed', 'not-killed', {
    state: 'ready'
  })
  const structSessionId = '22222222-2222-4222-8222-222222222222'
  const structuredThrows = createDockDispatch({
    terminalHandle: `${STRUCTURED_WORKER_HANDLE_PREFIX}${structSessionId}`,
    paneKey: `agent-session:${structSessionId}`,
    processIncarnation: `structured-agent-session:${structSessionId}`,
    state: 'ready'
  })
  const runtime = makeRuntime(terminals, { structuredHostThrows: true })
  const stop = (id: string, rt = runtime) => stopWorkerFromOwnerDock(rt, id, undefined)

  // 1. closeTerminal throws -> remains stop_unknown, visible, owned
  expect((await stop(closeThrows.dispatchId)).state).toBe('stop_unknown')
  expect(db.getWorkerDispatch(closeThrows.dispatchId)?.state).toBe('stop_unknown')
  expect(db.getWorkerTerminalResourceByOwner(closeThrows.dispatchId)?.ownership_state).toBe('owned')

  // 2. closeTerminal returns ptyKilled: false (initial, unremintable retry, & reminted retry) -> remains stop_unknown, owned
  expect((await stop(ptyNotKilled.dispatchId)).state).toBe('stop_unknown')
  terminals.get('term_not_killed')!.unremintable = true
  expect((await stop(ptyNotKilled.dispatchId)).state).toBe('stop_unknown')
  terminals.get('term_not_killed')!.unremintable = false
  expect((await stop(ptyNotKilled.dispatchId)).state).toBe('stop_unknown')
  expect(db.getWorkerTerminalResourceByOwner(ptyNotKilled.dispatchId)?.ownership_state).toBe(
    'owned'
  )

  // 3. Structured worker stop returns { stopped: false } AND structured host throw -> remains stop_unknown, owned
  const runtimeNormalHost = makeRuntime(terminals)
  expect((await stop(structuredThrows.dispatchId, runtimeNormalHost)).state).toBe('stop_unknown')
  expect((await stop(structuredThrows.dispatchId, runtimeNormalHost)).state).toBe('stop_unknown')
  expect((await stop(structuredThrows.dispatchId)).state).toBe('stop_unknown')
  expect(db.getWorkerTerminalResourceByOwner(structuredThrows.dispatchId)?.ownership_state).toBe(
    'owned'
  )

  // 4. Same-runtime early starting (!handle && !resource && !incarnation) and unattached dispatches never count as proven exited or blindly settle to stopped
  expect(isWorkerDockRowOwnerStoppable('starting')).toBe(false)
  expect(isWorkerDockRowOwnerStoppable('starting', 'launching_agent')).toBe(false)
  expect(isWorkerDockRowOwnerStoppable('starting', 'awaiting_agent')).toBe(true)
  const inFlightStarting = createDockDispatch()
  expect(await probeLocalDockWorkerProvenExited(runtime, db, inFlightStarting.dispatchId)).toBe(
    false
  )
  await expect(stop(inFlightStarting.dispatchId)).rejects.toMatchObject({
    code: 'dispatch_inactive'
  })
  expect(db.getWorkerDispatch(inFlightStarting.dispatchId)?.state).toBe('starting')

  const fixedNow = 1_800_000_000_000
  const unattachedReady = createDockDispatch({ state: 'ready' })
  const unattachedStartUnknown = createDockDispatch()
  db.db
    .prepare("UPDATE worker_dispatches SET state = 'start_unknown' WHERE dispatch_id = ?")
    .run(unattachedStartUnknown.dispatchId)
  db.db
    .prepare('UPDATE worker_dock_facts SET changed_at = ? WHERE dispatch_id IN (?, ?)')
    .run(
      fixedNow - WORKER_DOCK_UNKNOWN_MS - WORKER_DOCK_STALE_STARTING_MS - 5_000,
      unattachedReady.dispatchId,
      unattachedStartUnknown.dispatchId
    )
  await reconcileStaleWorkerDockDispatches(db, source, runtime, fixedNow)
  expect(db.getWorkerDispatch(unattachedStartUnknown.dispatchId)?.state).toBe('start_unknown')
  expect(db.getWorkerDispatch(unattachedReady.dispatchId)?.state).toBe('ready')
  expect(await checkClearBlocked()).toMatchObject({ details: { reason: 'workerTaskOpen' } })
  expect(await probeLocalDockWorkerProvenExited(runtime, db, unattachedReady.dispatchId)).toBe(
    false
  )
  expect((await stop(unattachedStartUnknown.dispatchId)).state).toBe('stop_unknown')
  expect((await stop(unattachedReady.dispatchId)).state).toBe('stop_unknown')
  expect((await stop(unattachedReady.dispatchId)).state).toBe('stop_unknown')
  db.db
    .prepare('UPDATE worker_dock_facts SET changed_at = ? WHERE dispatch_id IN (?, ?)')
    .run(
      fixedNow - WORKER_DOCK_UNKNOWN_MS - WORKER_DOCK_STALE_STOPPING_MS - 5_000,
      unattachedReady.dispatchId,
      unattachedStartUnknown.dispatchId
    )
  await reconcileStaleWorkerDockDispatches(db, source, runtime, fixedNow)
  expect(db.getWorkerDispatch(unattachedStartUnknown.dispatchId)?.state).toBe('stop_unknown')
  expect(db.getWorkerDispatch(unattachedReady.dispatchId)?.state).toBe('stop_unknown')
  expect(await checkClearBlocked()).toMatchObject({ details: { reason: 'workerTaskOpen' } })

  // All failed stops remain visible & retryable in dock, while in-flight starting is visible & non-stoppable, and /clear remains blocked!
  const rowsWhileFailed = readWorkerDock(db, { party, direction: 'around' }).rows
  expect(rowsWhileFailed.map((r) => r.dispatchId).sort()).toEqual(
    [
      closeThrows.dispatchId,
      inFlightStarting.dispatchId,
      ptyNotKilled.dispatchId,
      structuredThrows.dispatchId,
      unattachedReady.dispatchId,
      unattachedStartUnknown.dispatchId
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

  // Once remaining unsettled rows are settled, dock empties and /clear is admitted
  db.db
    .prepare("UPDATE worker_dispatches SET state = 'stopped' WHERE dispatch_id IN (?, ?, ?, ?)")
    .run(
      structuredThrows.dispatchId,
      inFlightStarting.dispatchId,
      unattachedReady.dispatchId,
      unattachedStartUnknown.dispatchId
    )
  expect(readWorkerDock(db, { party, direction: 'around', currentOnly: true }).rows).toEqual([])
  expect(await checkClearBlocked()).toBeNull()
})

it('keeps the only unresolved local worker actionable past an hour until its exit is proven', async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: 1_800_000_000_000 })
  const terminals = new Map<string, TerminalMockState>()
  const { dispatchId } = createTerminalDispatch(terminals, 'term_retry', 'throw', {
    state: 'ready',
    verdict: 'unverifiable'
  })
  const runtime = makeRuntime(terminals)
  const stop = () => stopWorkerFromOwnerDock(runtime, dispatchId, undefined)
  const current = () => readWorkerDock(db, { party, direction: 'around', currentOnly: true }).rows

  expect((await stop()).state).toBe('stop_unknown')
  expect(current()).toHaveLength(1)

  const afterDeadline = Date.now() + WORKER_DOCK_UNKNOWN_MS + 1
  vi.setSystemTime(afterDeadline)
  await reconcileStaleWorkerDockDispatches(db, source, runtime, afterDeadline)
  expect(current()).toMatchObject([{ dispatchId, stoppable: true, ownerActionsAvailable: true }])
  expect(await checkClearBlocked()).toMatchObject({ details: { reason: 'workerTaskOpen' } })
  expect((await stop()).state).toBe('stop_unknown')
  expect(db.getWorkerTerminalResourceByOwner(dispatchId)?.ownership_state).toBe('owned')

  terminals.get('term_retry')!.verdict = 'exited'
  expect((await stop()).state).toBe('stopped')
  expect(db.getWorkerTerminalResourceByOwner(dispatchId)?.ownership_state).toBe('released')
  expect(current()).toEqual([])
  expect(await checkClearBlocked()).toBeNull()

  const directory = mkdtempSync(join(tmpdir(), 'dock-retry-'))
  try {
    const path = join(directory, 'orchestration.db')
    db.db.prepare('VACUUM INTO ?').run(path)
    const reopened = new OrchestrationDb(path)
    try {
      expect(reopened.getWorkerDispatch(dispatchId)?.state).toBe('stopped')
      expect(reopened.getWorkerTerminalResourceByOwner(dispatchId)?.ownership_state).toBe(
        'released'
      )
      expect(
        readWorkerDock(reopened, { party, direction: 'around', currentOnly: true }).rows
      ).toEqual([])
      expect(await checkClearBlocked(reopened)).toBeNull()
    } finally {
      reopened.close()
    }
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

it('re-probes timed-out starting and stopping dispatches before reclaiming, keeping live processes visible, owned, and blocking /clear while reclaiming proven-exited ones', async () => {
  const now = 1_800_000_000_000
  const terminals = new Map<string, TerminalMockState>()

  const timedOutStarting = createTerminalDispatch(terminals, 'term_start_live', 'kill')
  db.db
    .prepare('UPDATE worker_dock_facts SET changed_at = ? WHERE dispatch_id = ?')
    .run(now - WORKER_DOCK_STALE_STARTING_MS - 1_000, timedOutStarting.dispatchId)

  const timedOutStopping = createTerminalDispatch(terminals, 'term_stop_live', 'kill', {
    state: 'ready'
  })
  db.beginWorkerStop(timedOutStopping.dispatchId, 'epoch-live')
  db.db
    .prepare('UPDATE worker_dock_facts SET changed_at = ? WHERE dispatch_id = ?')
    .run(now - WORKER_DOCK_STALE_STOPPING_MS - 1_000, timedOutStopping.dispatchId)

  const canceledItemDispatch = createTerminalDispatch(terminals, 'term_cancel', 'kill', {
    originRef: 'bot-item:item_cancel_1',
    state: 'ready'
  })
  const doneItemLiveDispatch = createTerminalDispatch(terminals, 'term_done_live', 'kill', {
    originRef: 'bot-item:item_done_1',
    state: 'ready'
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
  const ownership = (id: string) => db.getWorkerTerminalResourceByOwner(id)?.ownership_state
  expect(db.getWorkerDispatch(heavySetupStarting.dispatchId)?.state).toBe('starting')
  expect(ownership(timedOutStarting.dispatchId)).toBe('owned')
  expect(ownership(timedOutStopping.dispatchId)).toBe('owned')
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
  expect(ownership(timedOutStarting.dispatchId)).toBe('released')
  expect(ownership(timedOutStopping.dispatchId)).toBe('released')

  // Closed Bot Item: canceled kills & settles; done preserves live worker & owned resource
  await settleDispatchesForClosedBotItem(runtime, 'item_cancel_1', 'canceled')
  expect(db.getWorkerDispatch(canceledItemDispatch.dispatchId)?.state).toBe('stopped')
  expect(ownership(canceledItemDispatch.dispatchId)).toBe('released')

  await settleDispatchesForClosedBotItem(runtime, 'item_done_1', 'done')
  expect(db.getWorkerDispatch(doneItemLiveDispatch.dispatchId)?.state).toBe('ready')
  expect(ownership(doneItemLiveDispatch.dispatchId)).toBe('owned')

  // Idle chat with unsettled dispatch fails closed on SQLite read error and bootstrap quit/stat errors while keeping ENOENT cold-chat safe
  const brokenDb = new OrchestrationDb(':memory:')
  brokenDb.close()
  expect(() => hasUnsettledWorkerDockDispatch(brokenDb, source)).toThrow()
  expect(await checkClearBlocked(brokenDb)).toMatchObject({
    code: 'agent_session_journal_unreadable',
    details: { reason: 'journalUnavailable' }
  })
  const tempDir = mkdtempSync(join(tmpdir(), 'dock-bootstrap-'))
  try {
    const nullCtx = {
      getOrchestrationDbIfAvailable: () => null,
      getExistingOrchestrationDb: () => null
    }
    expect(
      readSessionUnsettledWorkerDockDispatches(nullCtx, source, join(tempDir, 'missing.db'))
    ).toBe(false)
    const quitDbFile = join(tempDir, 'orchestration.db')
    writeFileSync(quitDbFile, '')
    expect(() => readSessionUnsettledWorkerDockDispatches(nullCtx, source, quitDbFile)).toThrow(
      /closed for quit/
    )
    expect(() =>
      readSessionUnsettledWorkerDockDispatches(nullCtx, source, join(tempDir, 'io\0err.db'))
    ).toThrow()
  } finally {
    rmSync(tempDir, { recursive: true, force: true })
  }
})
