import { describe, expect, it, vi } from 'vitest'
import type { AgentSessionContextUsage } from '../../shared/agent-session/conversation-context/agent-session-context-usage'
import type { AgentSessionConversationCommandResult } from '../../shared/agent-session/conversation-context/agent-session-conversation-command'
import type { AgentSessionMutationResult } from '../../shared/agent-session/agent-session-wire'
import {
  AntigravityAutoCompactCoordinator,
  DEFAULT_ANTIGRAVITY_AUTO_COMPACT_TOKENS_DIRECT,
  DEFAULT_ANTIGRAVITY_AUTO_COMPACT_TOKENS_WITH_RELAY,
  resolveAntigravityAutoCompactTokenThreshold
} from './antigravity-auto-compact'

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
    let clock = 10_000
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
})
