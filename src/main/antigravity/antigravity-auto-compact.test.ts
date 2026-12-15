import { describe, expect, it, vi } from 'vitest'
import type { AgentSessionContextUsage } from '../../shared/agent-session/conversation-context/agent-session-context-usage'
import type { AgentSessionConversationCommandResult } from '../../shared/agent-session/conversation-context/agent-session-conversation-command'
import type { AgentSessionMutationResult } from '../../shared/agent-session/agent-session-wire'
import { parseAgentSessionOperationTimestamp } from '../../shared/agent-session/lifecycle/operations/agent-session-host-authority'
import {
  AntigravityAutoCompactCoordinator,
  DEFAULT_ANTIGRAVITY_AUTO_COMPACT_TOKENS_DIRECT,
  DEFAULT_ANTIGRAVITY_AUTO_COMPACT_TOKENS_WITH_RELAY,
  resolveAntigravityAutoCompactTokenThreshold,
  type AntigravityLatestTurnContextUsage
} from './antigravity-auto-compact'
import {
  bindAntigravityAutoCompactHost,
  createAntigravityCompactionSettlementWaiter,
  createAntigravityLatestTurnContextUsageReader,
  type AntigravityHostTurnCompletionSubscriber,
  type AntigravityHostWorkSnapshot
} from './antigravity-auto-compact-host'

function completedCompactResult(): AgentSessionMutationResult<AgentSessionConversationCommandResult> {
  return {
    ok: true,
    replayed: false,
    fence: 1,
    cursor: { epoch: 'e1', sequence: 1 },
    value: { command: 'compact', state: 'completed' }
  }
}

function estimateUsage(tokens: number, capturedAt = 1): AgentSessionContextUsage {
  return {
    window: { tokens: 1_000_000, capturedAt },
    used: {
      kind: 'estimate',
      capturedAt,
      usage: {
        inputTokens: tokens,
        cacheCreationInputTokens: 0,
        cacheReadInputTokens: 0,
        outputTokens: 0
      }
    }
  }
}

describe('resolveAntigravityAutoCompactTokenThreshold', () => {
  it('uses 450K with relay enabled, 130K when relay disabled, and honors explicit overrides', () => {
    expect(resolveAntigravityAutoCompactTokenThreshold({})).toBe(
      DEFAULT_ANTIGRAVITY_AUTO_COMPACT_TOKENS_WITH_RELAY
    )
    expect(DEFAULT_ANTIGRAVITY_AUTO_COMPACT_TOKENS_WITH_RELAY).toBe(450_000)
    expect(
      resolveAntigravityAutoCompactTokenThreshold({ MONICA_ANTIGRAVITY_GZIP_RELAY: '0' })
    ).toBe(DEFAULT_ANTIGRAVITY_AUTO_COMPACT_TOKENS_DIRECT)
    expect(DEFAULT_ANTIGRAVITY_AUTO_COMPACT_TOKENS_DIRECT).toBe(130_000)
    expect(
      resolveAntigravityAutoCompactTokenThreshold({
        MONICA_ANTIGRAVITY_GZIP_RELAY: '0',
        MONICA_ANTIGRAVITY_AUTO_COMPACT_TOKENS: '250000'
      })
    ).toBe(250_000)
    expect(
      resolveAntigravityAutoCompactTokenThreshold({ MONICA_ANTIGRAVITY_AUTO_COMPACT_TOKENS: '0' })
    ).toBe(0)
    expect(
      resolveAntigravityAutoCompactTokenThreshold({ MONICA_ANTIGRAVITY_AUTO_COMPACT_TOKENS: 'off' })
    ).toBe(0)
    expect(
      resolveAntigravityAutoCompactTokenThreshold({
        MONICA_ANTIGRAVITY_AUTO_COMPACT_TOKENS: 'false'
      })
    ).toBe(0)
  })
})

describe('AntigravityAutoCompactCoordinator', () => {
  it('triggers compaction when tokens reach threshold and blocks loops until fresh usage arrives', async () => {
    const runCompact = vi.fn(async () => completedCompactResult())
    const coordinator = new AntigravityAutoCompactCoordinator({
      isAntigravitySession: (id) => id === 'agy-1',
      runCompact,
      tokenThreshold: () => 150_000
    })

    // Below threshold: no compaction.
    coordinator.observeContextUsage('agy-1', estimateUsage(149_999))
    expect(await coordinator.maybeCompact('agy-1', 'turn-end')).toEqual({
      attempted: false,
      compacted: false
    })

    // At threshold: compacts once.
    coordinator.observeContextUsage('agy-1', estimateUsage(150_000))
    expect(await coordinator.maybeCompact('agy-1', 'turn-end')).toEqual({
      attempted: true,
      compacted: true,
      reason: 'tokens'
    })
    expect(runCompact).toHaveBeenCalledTimes(1)

    // Antigravity dialect emits `unknown` after compaction (compactionUsageIsStale: true).
    coordinator.observeContextUsage('agy-1', { used: { kind: 'unknown', capturedAt: 2 } })
    // Even if relay wireBytes high-water mark arrives before fresh usage, do not loop.
    coordinator.observeRelayTelemetry({
      sessionId: 'agy-1',
      wireBytes: 900_000,
      wireBudgetBytes: 1_000_000,
      nearWireBudget: true
    })
    expect(await coordinator.maybeCompact('agy-1', 'before-send')).toEqual({
      attempted: false,
      compacted: false
    })
    expect(runCompact).toHaveBeenCalledTimes(1)

    // Once a subsequent real usage arrives, coordinator re-arms.
    coordinator.observeContextUsage('agy-1', estimateUsage(160_000, 3))
    expect(await coordinator.maybeCompact('agy-1', 'before-send')).toEqual({
      attempted: true,
      compacted: true,
      reason: 'tokens'
    })
    expect(runCompact).toHaveBeenCalledTimes(2)
  })

  it('triggers compaction on wireBytes >= 85% budget even when token threshold is disabled', async () => {
    const runCompact = vi.fn(async () => completedCompactResult())
    const coordinator = new AntigravityAutoCompactCoordinator({
      isAntigravitySession: () => true,
      runCompact,
      tokenThreshold: () => 0
    })

    coordinator.observeRelayTelemetry({
      sessionId: 'agy-wire',
      wireBytes: 860_000,
      wireBudgetBytes: 1_000_000,
      nearWireBudget: true
    })
    const res = await coordinator.maybeCompact('agy-wire', 'before-send')
    expect(res).toEqual({ attempted: true, compacted: true, reason: 'wire-budget' })
    expect(runCompact).toHaveBeenCalledTimes(1)
  })

  it('deduplicates concurrent turn-end and before-send triggers', async () => {
    let resolveCompact: (() => void) | undefined
    const runCompact = vi.fn(
      () =>
        new Promise<AgentSessionMutationResult<AgentSessionConversationCommandResult>>(
          (resolve) => {
            resolveCompact = () => resolve(completedCompactResult())
          }
        )
    )
    const coordinator = new AntigravityAutoCompactCoordinator({
      isAntigravitySession: () => true,
      runCompact,
      tokenThreshold: () => 100_000
    })
    coordinator.observeContextUsage('agy-race', estimateUsage(120_000))

    const p1 = coordinator.maybeCompact('agy-race', 'turn-end')
    const p2 = coordinator.maybeCompact('agy-race', 'before-send')
    resolveCompact?.()

    const [r1, r2] = await Promise.all([p1, p2])
    expect(r1).toEqual({ attempted: true, compacted: true, reason: 'tokens' })
    expect(r2).toEqual({ attempted: false, compacted: false })
    expect(runCompact).toHaveBeenCalledTimes(1)
  })

  it('degrades gracefully with warning and cooldown when compaction fails, and ignores non-antigravity sessions', async () => {
    let clock = 1_765_769_400_000
    const warn = vi.fn()
    const runCompact = vi.fn(async () => {
      throw new Error('upstream 500')
    })
    const coordinator = new AntigravityAutoCompactCoordinator({
      isAntigravitySession: (id) => id === 'agy-fail',
      runCompact,
      tokenThreshold: () => 100_000,
      failureCooldownMs: 60_000,
      now: () => clock,
      warn
    })

    // Non-antigravity session is ignored.
    coordinator.observeContextUsage('claude-1', estimateUsage(500_000))
    expect(await coordinator.maybeCompact('claude-1', 'before-send')).toEqual({
      attempted: false,
      compacted: false
    })

    // Failure degrades without throwing and enters cooldown.
    coordinator.observeContextUsage('agy-fail', estimateUsage(200_000))
    expect(await coordinator.maybeCompact('agy-fail', 'before-send')).toEqual({
      attempted: true,
      compacted: false,
      reason: 'tokens'
    })
    expect(warn).toHaveBeenCalledTimes(1)

    clock += 30_000
    expect(await coordinator.maybeCompact('agy-fail', 'before-send')).toEqual({
      attempted: false,
      compacted: false
    })
    expect(runCompact).toHaveBeenCalledTimes(1)

    // After cooldown expires, retries cleanly.
    clock += 35_000
    expect(await coordinator.maybeCompact('agy-fail', 'before-send')).toEqual({
      attempted: true,
      compacted: false,
      reason: 'tokens'
    })
    expect(runCompact).toHaveBeenCalledTimes(2)
  })

  it('reads persisted latest-turn contextUsage when ephemeral observeContextUsage is never called (ACP path) and blocks loops', async () => {
    let persisted: AntigravityLatestTurnContextUsage | null = {
      turnId: 'turn-1',
      contextUsage: estimateUsage(467_975, 100)
    }
    const runCompact = vi.fn(async () => completedCompactResult())
    const coordinator = new AntigravityAutoCompactCoordinator({
      isAntigravitySession: (id) => id === 'agy-acp',
      runCompact,
      readLatestTurnContextUsage: async () => persisted,
      tokenThreshold: () => 450_000
    })

    // First turn-end reads persisted usage directly without any ephemeral observeContextUsage call.
    expect(await coordinator.maybeCompact('agy-acp', 'turn-end')).toEqual({
      attempted: true,
      compacted: true,
      reason: 'tokens'
    })
    expect(runCompact).toHaveBeenCalledTimes(1)

    // Stale persisted turn with same turnId & capturedAt must not re-trigger.
    expect(await coordinator.maybeCompact('agy-acp', 'before-send')).toEqual({
      attempted: false,
      compacted: false
    })
    // A `/compact` turn with `unknown` usage must not re-trigger or clear awaitingFreshUsage.
    persisted = {
      turnId: 'compact:antigravity-auto-compact:op-1',
      contextUsage: { used: { kind: 'unknown', capturedAt: 200 } }
    }
    expect(await coordinator.maybeCompact('agy-acp', 'before-send')).toEqual({
      attempted: false,
      compacted: false
    })
    // Even a `/compact` turn carrying stale high tokens must never trigger compaction.
    persisted = {
      turnId: 'compact:antigravity-auto-compact:op-2',
      contextUsage: estimateUsage(467_975, 250)
    }
    expect(await coordinator.maybeCompact('agy-acp', 'before-send')).toEqual({
      attempted: false,
      compacted: false
    })
    // Older/same capturedAt on another turnId must also stay blocked while awaiting fresh usage.
    persisted = {
      turnId: 'turn-old',
      contextUsage: estimateUsage(470_000, 100)
    }
    expect(await coordinator.maybeCompact('agy-acp', 'before-send')).toEqual({
      attempted: false,
      compacted: false
    })
    expect(runCompact).toHaveBeenCalledTimes(1)

    // Strictly newer turn with post-compaction usage clears awaitingFreshUsage (below threshold).
    persisted = {
      turnId: 'turn-2',
      contextUsage: estimateUsage(47_802, 300)
    }
    expect(await coordinator.maybeCompact('agy-acp', 'turn-end')).toEqual({
      attempted: false,
      compacted: false
    })

    // Later turn crosses threshold again and triggers compaction cleanly.
    persisted = {
      turnId: 'turn-3',
      contextUsage: estimateUsage(455_000, 400)
    }
    expect(await coordinator.maybeCompact('agy-acp', 'before-send')).toEqual({
      attempted: true,
      compacted: true,
      reason: 'tokens'
    })
    expect(runCompact).toHaveBeenCalledTimes(2)
  })

  it('compacts immediately on before-send for a resumed session with an already-large persisted turn', async () => {
    const runCompact = vi.fn(async () => completedCompactResult())
    const coordinator = new AntigravityAutoCompactCoordinator({
      isAntigravitySession: () => true,
      runCompact,
      readLatestTurnContextUsage: async () => ({
        turnId: 'turn-resumed',
        contextUsage: estimateUsage(468_215, 500)
      }),
      tokenThreshold: () => 450_000
    })

    expect(await coordinator.maybeCompact('agy-resumed', 'before-send')).toEqual({
      attempted: true,
      compacted: true,
      reason: 'tokens'
    })
    expect(runCompact).toHaveBeenCalledTimes(1)
  })

  it('blocks before-send until waitForCompactionSettled resolves (both before-send and turn-end -> before-send)', async () => {
    let settleFirst: ((settled: boolean) => void) | undefined
    const waitForCompactionSettled = vi.fn(
      () =>
        new Promise<boolean>((resolve) => {
          settleFirst = resolve
        })
    )
    const runCompact = vi.fn(async () => completedCompactResult())
    const coordinator = new AntigravityAutoCompactCoordinator({
      isAntigravitySession: () => true,
      runCompact,
      readLatestTurnContextUsage: async () => ({
        turnId: 'turn-1',
        contextUsage: estimateUsage(460_000, 100)
      }),
      waitForCompactionSettled,
      tokenThreshold: () => 450_000
    })

    // Path A: before-send triggers compaction and must wait for settlement, not handover.
    let beforeSendFinished = false
    const beforeSendPromise = coordinator.maybeCompact('agy-wait-1', 'before-send').then((res) => {
      beforeSendFinished = true
      return res
    })
    await vi.waitFor(() => expect(waitForCompactionSettled).toHaveBeenCalledTimes(1))
    expect(beforeSendFinished).toBe(false)

    settleFirst?.(true)
    expect(await beforeSendPromise).toEqual({
      attempted: true,
      compacted: true,
      reason: 'tokens'
    })
    expect(beforeSendFinished).toBe(true)

    // Path B: turn-end starts compaction in background; concurrent before-send waits until settled.
    let settleSecond: ((settled: boolean) => void) | undefined
    waitForCompactionSettled.mockImplementationOnce(
      () =>
        new Promise<boolean>((resolve) => {
          settleSecond = resolve
        })
    )
    const turnEndPromise = coordinator.maybeCompact('agy-wait-2', 'turn-end')
    await vi.waitFor(() => expect(waitForCompactionSettled).toHaveBeenCalledTimes(2))

    let concurrentSendFinished = false
    const concurrentSendPromise = coordinator
      .maybeCompact('agy-wait-2', 'before-send')
      .then((res) => {
        concurrentSendFinished = true
        return res
      })
    await Promise.resolve()
    expect(concurrentSendFinished).toBe(false)

    settleSecond?.(true)
    expect(await turnEndPromise).toEqual({
      attempted: true,
      compacted: true,
      reason: 'tokens'
    })
    expect(await concurrentSendPromise).toEqual({
      attempted: false,
      compacted: false
    })
    expect(concurrentSendFinished).toBe(true)
    expect(runCompact).toHaveBeenCalledTimes(2)
  })

  it('enters cooldown and warns when waitForCompactionSettled returns false (timeout/failure)', async () => {
    let clock = 1_765_769_400_000
    const warn = vi.fn()
    const runCompact = vi.fn(async () => completedCompactResult())
    const waitForCompactionSettled = vi.fn(async () => false)
    const coordinator = new AntigravityAutoCompactCoordinator({
      isAntigravitySession: () => true,
      runCompact,
      readLatestTurnContextUsage: async () => ({
        turnId: 'turn-1',
        contextUsage: estimateUsage(460_000, 100)
      }),
      waitForCompactionSettled,
      tokenThreshold: () => 450_000,
      failureCooldownMs: 60_000,
      now: () => clock,
      warn
    })

    expect(await coordinator.maybeCompact('agy-timeout', 'before-send')).toEqual({
      attempted: true,
      compacted: false,
      reason: 'tokens'
    })
    expect(warn).toHaveBeenCalledTimes(1)

    // Within cooldown: degrades cleanly without retrying.
    clock += 30_000
    expect(await coordinator.maybeCompact('agy-timeout', 'before-send')).toEqual({
      attempted: false,
      compacted: false
    })
    expect(runCompact).toHaveBeenCalledTimes(1)

    // After cooldown expires, retries and succeeds once settlement returns true.
    clock += 35_000
    waitForCompactionSettled.mockResolvedValueOnce(true)
    expect(await coordinator.maybeCompact('agy-timeout', 'before-send')).toEqual({
      attempted: true,
      compacted: true,
      reason: 'tokens'
    })
    expect(runCompact).toHaveBeenCalledTimes(2)
  })

  it('passes a timestamped operationId accepted by parseAgentSessionOperationTimestamp and logs refusal details on !ok', async () => {
    const passedOperationIds: string[] = []
    const warn = vi.fn()
    const now = 1_765_769_400_123
    const runCompact = vi.fn(
      async (
        _sessionId: string,
        operationId: string
      ): Promise<AgentSessionMutationResult<AgentSessionConversationCommandResult>> => {
        passedOperationIds.push(operationId)
        return {
          ok: false,
          refusal: {
            code: 'agent_session_operation_invalid',
            message: 'Invalid operation ID',
            details: { reason: 'operationIdInvalid' }
          } as never
        }
      }
    )
    const coordinator = new AntigravityAutoCompactCoordinator({
      isAntigravitySession: () => true,
      runCompact,
      readLatestTurnContextUsage: async () => ({
        turnId: 'turn-1',
        contextUsage: estimateUsage(460_000, 100)
      }),
      tokenThreshold: () => 450_000,
      now: () => now,
      warn
    })

    expect(await coordinator.maybeCompact('agy-op-id', 'before-send')).toEqual({
      attempted: true,
      compacted: false,
      reason: 'tokens'
    })
    expect(passedOperationIds).toHaveLength(1)
    expect(parseAgentSessionOperationTimestamp(passedOperationIds[0]!)).toBe(now)
    expect(warn).toHaveBeenCalledWith(
      'Antigravity auto-compaction did not complete; degrading to normal flow',
      expect.objectContaining({
        sessionId: 'agy-op-id',
        operationId: passedOperationIds[0],
        ok: false,
        refusalCode: 'agent_session_operation_invalid',
        refusalMessage: 'Invalid operation ID',
        refusalDetails: { reason: 'operationIdInvalid' }
      })
    )
  })
})

function mockWorkSnapshot(input: {
  activeTurnId?: string | null
  working?: boolean
  owesAnySend?: boolean
  latestTurn?: {
    turnId: string
    state: 'running' | 'completed' | 'interrupted' | 'unverifiable'
    outcome?: 'success' | 'failure' | 'cancellation'
    contextUsage?: AgentSessionContextUsage
  } | null
}): AntigravityHostWorkSnapshot {
  return {
    activeTurnId: () => input.activeTurnId ?? null,
    working: () => input.working ?? false,
    owesAnySend: () => input.owesAnySend ?? false,
    publishedLatestTurn: () =>
      input.latestTurn
        ? {
            itemId: `turn:${input.latestTurn.turnId}`,
            observedAt: 1,
            turn: input.latestTurn
          }
        : null
  }
}

describe('antigravity-auto-compact-host helpers', () => {
  it('reads persisted latest-turn contextUsage from currentWork and falls back to at-rest reader', async () => {
    const readCurrentWork = vi.fn(async () => null)
    const readCurrentWorkAtRest = vi.fn(async () =>
      mockWorkSnapshot({
        latestTurn: {
          turnId: 'turn-rest',
          state: 'completed',
          outcome: 'success',
          contextUsage: estimateUsage(470_000, 999)
        }
      })
    )
    const reader = createAntigravityLatestTurnContextUsageReader({
      readCurrentWork,
      readCurrentWorkAtRest,
      hasSessionRecord: () => true
    })

    const usage = await reader('agy-rest')
    expect(usage).toEqual({
      turnId: 'turn-rest',
      contextUsage: estimateUsage(470_000, 999)
    })
    expect(readCurrentWork).toHaveBeenCalledTimes(1)
    expect(readCurrentWorkAtRest).toHaveBeenCalledTimes(1)
  })

  it('waits for compact turn completion via turnCompletions and handles timeout/failure cleanly', async () => {
    const subscribers = new Map<string, AntigravityHostTurnCompletionSubscriber>()
    let currentWork: AntigravityHostWorkSnapshot | null = mockWorkSnapshot({
      activeTurnId: 'compact:op-1',
      working: true,
      latestTurn: { turnId: 'compact:op-1', state: 'running' }
    })
    const wait = createAntigravityCompactionSettlementWaiter({
      readCurrentWork: async () => currentWork,
      observeJournalPublications: () => () => undefined,
      subscribeTurnCompletions: (sub) => {
        subscribers.set(sub.id, sub)
        return () => {
          subscribers.delete(sub.id)
        }
      },
      timeoutMs: 50
    })

    const settledPromise = wait('agy-1', 'op-1')
    await vi.waitFor(() => expect(subscribers.size).toBe(1))
    const sub = [...subscribers.values()][0]
    sub?.emit({
      type: 'completion',
      completion: { sessionId: 'agy-1', turnId: 'compact:op-1', outcome: 'success' }
    })
    expect(await settledPromise).toBe(true)
    expect(subscribers.size).toBe(0)

    // Timeout degrades to false cleanly.
    currentWork = mockWorkSnapshot({
      activeTurnId: 'compact:op-2',
      working: true,
      latestTurn: { turnId: 'compact:op-2', state: 'running' }
    })
    expect(await wait('agy-1', 'op-2')).toBe(false)
    expect(subscribers.size).toBe(0)
  })

  it('bindAntigravityAutoCompactHost ignores compact: turn completions', async () => {
    let turnSub: AntigravityHostTurnCompletionSubscriber | undefined
    const runCompact = vi.fn(async () => completedCompactResult())
    const readLatestTurnContextUsage = vi.fn(async () => ({
      turnId: 'turn-1',
      contextUsage: estimateUsage(460_000, 100)
    }))
    const host = bindAntigravityAutoCompactHost({
      deps: {
        isAntigravitySession: () => true,
        runCompact,
        readLatestTurnContextUsage,
        tokenThreshold: () => 450_000
      },
      subscribeContextUsage: () => () => undefined,
      subscribeTurnCompletions: (sub) => {
        turnSub = sub
        return () => undefined
      }
    })

    turnSub?.emit({
      type: 'completion',
      completion: { sessionId: 'agy-1', turnId: 'compact:op-1', outcome: 'success' }
    })
    await Promise.resolve()
    expect(readLatestTurnContextUsage).not.toHaveBeenCalled()
    expect(runCompact).not.toHaveBeenCalled()

    host.dispose()
  })
})
