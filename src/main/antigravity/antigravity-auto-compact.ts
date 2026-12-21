// Minimal-threshold automatic pre-compaction coordinator for Antigravity (`agy acp`) sessions.
// Triggers existing `/compact` when either reported context tokens reach the configured threshold
// OR gzipped relay wireBytes approach the 1 MB budget (85% high-water mark), while preventing
// compaction loops via stale-usage tracking (`compactionUsageIsStale`) and failure cooldown.

import { randomUUID } from 'node:crypto'
import {
  contextTokensFromUsage,
  type AgentSessionContextUsage
} from '../../shared/agent-session/conversation-context/agent-session-context-usage'
import type { AgentSessionConversationCommandResult } from '../../shared/agent-session/conversation-context/agent-session-conversation-command'
import type { AgentSessionMutationResult } from '../../shared/agent-session/agent-session-wire'
import { createStructuredAgentSessionOperationId } from '../../shared/agent-session/lifecycle/operations/structured-agent-session-mutation'
import { DEFAULT_WIRE_BUDGET_BYTES } from './antigravity-incremental-gzip'
import {
  isAntigravityGzipRelayEnabled,
  type AntigravityRelayTelemetryEvent
} from './antigravity-gzip-relay'
import { antigravityRequestDiagnostics } from './antigravity-request-diagnostics'
import { getConfiguredAntigravityRequestOptimizerState } from './antigravity-request-optimizer-config'

export const ANTIGRAVITY_AUTO_COMPACT_TOKENS_ENV = 'MONICA_ANTIGRAVITY_AUTO_COMPACT_TOKENS'
export const ANTIGRAVITY_AUTO_COMPACT_CALLER_KEY = 'trusted-local:antigravity-auto-compact'
export const DEFAULT_ANTIGRAVITY_AUTO_COMPACT_TOKENS_WITH_RELAY = 450_000
export const DEFAULT_ANTIGRAVITY_AUTO_COMPACT_TOKENS_DIRECT = 130_000
export const DEFAULT_ANTIGRAVITY_AUTO_COMPACT_TOKENS =
  DEFAULT_ANTIGRAVITY_AUTO_COMPACT_TOKENS_WITH_RELAY
const DEFAULT_FAILURE_COOLDOWN_MS = 60_000

export type AntigravityAutoCompactReason = 'tokens' | 'wire-budget'

export type AntigravityAutoCompactRunResult = {
  attempted: boolean
  compacted: boolean
  reason?: AntigravityAutoCompactReason
}

export type AntigravityLatestTurnContextUsage = {
  turnId?: string
  contextUsage: AgentSessionContextUsage
}

type SessionState = {
  usedTokens: number | null
  wireBytes: number | null
  wireBudgetBytes: number
  nearWireBudget: boolean
  awaitingFreshUsage: boolean
  inFlight: Promise<AntigravityAutoCompactRunResult> | null
  lastFailureAt: number | null
  latestObservedTurnId: string | null
  latestObservedCapturedAt: number | null
  compactedTurnId: string | null
  compactedCapturedAt: number | null
}

export type AntigravityAutoCompactDeps = {
  isAntigravitySession: (sessionId: string) => boolean
  runCompact: (
    sessionId: string,
    clientOperationId: string
  ) => Promise<AgentSessionMutationResult<AgentSessionConversationCommandResult>>
  readLatestTurnContextUsage?: (
    sessionId: string
  ) => AntigravityLatestTurnContextUsage | null | Promise<AntigravityLatestTurnContextUsage | null>
  waitForCompactionSettled?: (sessionId: string, clientOperationId: string) => Promise<boolean>
  tokenThreshold?: () => number
  failureCooldownMs?: number
  now?: () => number
  warn?: (message: string, fields?: Record<string, unknown>) => void
}

export function hasAntigravityAutoCompactEnvOverride(
  env: Readonly<Record<string, string | undefined>> = process.env
): boolean {
  const raw = env[ANTIGRAVITY_AUTO_COMPACT_TOKENS_ENV]
  return raw !== undefined && raw.trim() !== ''
}

/** Parse the single threshold env var (`MONICA_ANTIGRAVITY_AUTO_COMPACT_TOKENS`).
 *  Unset uses persisted app settings (default 450,000) when the gzip relay is enabled and 130,000
 *  when the relay is disabled; `0`, `false`, or `off` disables token-based triggering. */
export function resolveAntigravityAutoCompactTokenThreshold(
  env: Readonly<Record<string, string | undefined>> = process.env
): number {
  const raw = env[ANTIGRAVITY_AUTO_COMPACT_TOKENS_ENV]
  if (raw === undefined || raw.trim() === '') {
    return isAntigravityGzipRelayEnabled(env)
      ? getConfiguredAntigravityRequestOptimizerState().autoCompactTokens
      : DEFAULT_ANTIGRAVITY_AUTO_COMPACT_TOKENS_DIRECT
  }
  const normalized = raw.trim().toLowerCase()
  if (normalized === '0' || normalized === 'false' || normalized === 'off') {
    return 0
  }
  const parsed = Number.parseInt(normalized, 10)
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return 0
  }
  return parsed
}

function emptyState(): SessionState {
  return {
    usedTokens: null,
    wireBytes: null,
    wireBudgetBytes: DEFAULT_WIRE_BUDGET_BYTES,
    nearWireBudget: false,
    awaitingFreshUsage: false,
    inFlight: null,
    lastFailureAt: null,
    latestObservedTurnId: null,
    latestObservedCapturedAt: null,
    compactedTurnId: null,
    compactedCapturedAt: null
  }
}

function resetUsageForStaleCompaction(state: SessionState): void {
  state.usedTokens = null
  state.wireBytes = null
  state.nearWireBudget = false
  state.awaitingFreshUsage = true
}

export class AntigravityAutoCompactCoordinator {
  private readonly states = new Map<string, SessionState>()
  private readonly tokenThreshold: () => number
  private readonly failureCooldownMs: number
  private readonly now: () => number

  constructor(private readonly deps: AntigravityAutoCompactDeps) {
    this.tokenThreshold =
      deps.tokenThreshold ?? (() => resolveAntigravityAutoCompactTokenThreshold())
    this.failureCooldownMs = deps.failureCooldownMs ?? DEFAULT_FAILURE_COOLDOWN_MS
    this.now = deps.now ?? Date.now
  }

  observeContextUsage(sessionId: string, usage: AgentSessionContextUsage | null): void {
    if (usage === null) {
      this.states.delete(sessionId)
      return
    }
    const used = usage.used
    if (!used) {
      return
    }
    const state = this.getOrCreate(sessionId)
    if (used.kind === 'unknown') {
      // Emitted after Antigravity compaction (`compactionUsageIsStale: true`): block re-triggering
      // until a subsequent turn reports real post-compaction usage.
      resetUsageForStaleCompaction(state)
      return
    }
    const tokens =
      used.kind === 'report'
        ? used.usedTokens
        : used.kind === 'estimate'
          ? contextTokensFromUsage(used.usage)
          : null
    state.usedTokens = tokens
    state.latestObservedCapturedAt = used.capturedAt
    state.awaitingFreshUsage = false
  }

  observePersistedTurnContextUsage(
    sessionId: string,
    snapshot: AntigravityLatestTurnContextUsage | null
  ): void {
    if (!snapshot) {
      return
    }
    if (snapshot.turnId?.startsWith('compact:')) {
      const existing = this.states.get(sessionId)
      if (existing) {
        resetUsageForStaleCompaction(existing)
      }
      return
    }
    const used = snapshot.contextUsage.used
    if (!used) {
      return
    }
    if (used.kind === 'unknown') {
      const existing = this.states.get(sessionId)
      if (existing) {
        resetUsageForStaleCompaction(existing)
      }
      return
    }
    const state = this.getOrCreate(sessionId)
    const capturedAt = used.capturedAt
    if (state.awaitingFreshUsage) {
      const sameCompactedTurn =
        snapshot.turnId !== undefined &&
        state.compactedTurnId !== null &&
        snapshot.turnId === state.compactedTurnId
      const staleCapturedAt =
        state.compactedCapturedAt !== null && capturedAt <= state.compactedCapturedAt
      if (sameCompactedTurn || staleCapturedAt) {
        return
      }
    }
    const tokens =
      used.kind === 'report'
        ? used.usedTokens
        : used.kind === 'estimate'
          ? contextTokensFromUsage(used.usage)
          : null
    state.usedTokens = tokens
    if (snapshot.turnId !== undefined) {
      state.latestObservedTurnId = snapshot.turnId
    }
    state.latestObservedCapturedAt = capturedAt
    state.awaitingFreshUsage = false
  }

  observeRelayTelemetry(
    event: Pick<
      AntigravityRelayTelemetryEvent,
      'sessionId' | 'wireBytes' | 'wireBudgetBytes' | 'nearWireBudget'
    >
  ): void {
    const state = this.getOrCreate(event.sessionId)
    state.wireBytes = event.wireBytes
    state.wireBudgetBytes = event.wireBudgetBytes
    state.nearWireBudget = event.nearWireBudget
  }

  clearSession(sessionId: string): void {
    this.states.delete(sessionId)
  }

  shouldCompact(sessionId: string): { trigger: boolean; reason?: AntigravityAutoCompactReason } {
    if (!this.deps.isAntigravitySession(sessionId)) {
      return { trigger: false }
    }
    const state = this.states.get(sessionId)
    if (!state || state.awaitingFreshUsage || state.inFlight !== null) {
      return { trigger: false }
    }
    if (state.lastFailureAt !== null && this.now() - state.lastFailureAt < this.failureCooldownMs) {
      return { trigger: false }
    }
    const threshold = this.tokenThreshold()
    if (threshold > 0 && state.usedTokens !== null && state.usedTokens >= threshold) {
      return { trigger: true, reason: 'tokens' }
    }
    if (state.nearWireBudget) {
      return { trigger: true, reason: 'wire-budget' }
    }
    return { trigger: false }
  }

  async maybeCompact(
    sessionId: string,
    phase: 'turn-end' | 'before-send'
  ): Promise<AntigravityAutoCompactRunResult> {
    if (!this.deps.isAntigravitySession(sessionId)) {
      return { attempted: false, compacted: false }
    }
    const existing = this.states.get(sessionId)
    if (existing?.inFlight !== null && existing?.inFlight !== undefined) {
      if (phase === 'before-send') {
        await existing.inFlight.catch(() => undefined)
      }
      return { attempted: false, compacted: false }
    }
    if (this.deps.readLatestTurnContextUsage) {
      await this.refreshPersistedContextUsage(sessionId)
    }
    const state = this.states.get(sessionId)
    if (!state) {
      return { attempted: false, compacted: false }
    }
    if (state.inFlight !== null) {
      if (phase === 'before-send') {
        await state.inFlight.catch(() => undefined)
      }
      return { attempted: false, compacted: false }
    }
    const decision = this.shouldCompact(sessionId)
    if (!decision.trigger || !decision.reason) {
      return { attempted: false, compacted: false }
    }
    const reason = decision.reason
    const run = this.executeCompaction(sessionId, state, reason, phase)
    state.inFlight = run
    try {
      return await run
    } finally {
      if (state.inFlight === run) {
        state.inFlight = null
      }
    }
  }

  private async refreshPersistedContextUsage(sessionId: string): Promise<void> {
    if (!this.deps.readLatestTurnContextUsage) {
      return
    }
    try {
      const snapshot = await this.deps.readLatestTurnContextUsage(sessionId)
      this.observePersistedTurnContextUsage(sessionId, snapshot)
    } catch (error) {
      this.deps.warn?.('Failed to read persisted latest-turn context usage', {
        sessionId,
        error: error instanceof Error ? error.message : String(error)
      })
    }
  }

  private async executeCompaction(
    sessionId: string,
    state: SessionState,
    reason: AntigravityAutoCompactReason,
    phase: 'turn-end' | 'before-send'
  ): Promise<AntigravityAutoCompactRunResult> {
    const startedAt = this.now()
    const operationId = createStructuredAgentSessionOperationId(randomUUID, startedAt)
    const triggeringTurnId = state.latestObservedTurnId
    const triggeringCapturedAt = state.latestObservedCapturedAt
    const usedTokensAtTrigger = state.usedTokens
    const wireBytesAtTrigger = state.wireBytes
    const recordOutcome = (outcome: 'compacted' | 'failed'): void => {
      antigravityRequestDiagnostics.recordAutoCompact({
        time: this.now(),
        sessionId,
        reason,
        phase,
        usedTokens: usedTokensAtTrigger,
        wireBytes: wireBytesAtTrigger,
        durationMs: Math.max(0, this.now() - startedAt),
        outcome
      })
    }
    try {
      const result = await this.deps.runCompact(sessionId, operationId)
      const handedOver = result.ok && result.value.state === 'completed' && !result.value.error
      if (!handedOver) {
        state.lastFailureAt = this.now()
        recordOutcome('failed')
        this.deps.warn?.('Antigravity auto-compaction did not complete; degrading to normal flow', {
          sessionId,
          reason,
          phase,
          operationId,
          ok: result.ok,
          ...(result.ok
            ? { state: result.value.state, error: result.value.error }
            : {
                refusalCode: result.refusal.code,
                refusalMessage: result.refusal.message,
                ...(result.refusal.details !== undefined
                  ? { refusalDetails: result.refusal.details }
                  : {})
              })
        })
        return { attempted: true, compacted: false, reason }
      }
      if (this.deps.waitForCompactionSettled) {
        const settled = await this.deps.waitForCompactionSettled(sessionId, operationId)
        if (!settled) {
          state.lastFailureAt = this.now()
          recordOutcome('failed')
          this.deps.warn?.('Antigravity auto-compaction did not settle; degrading to normal flow', {
            sessionId,
            reason,
            phase,
            operationId
          })
          return { attempted: true, compacted: false, reason }
        }
      }
      resetUsageForStaleCompaction(state)
      state.compactedTurnId = triggeringTurnId
      state.compactedCapturedAt = triggeringCapturedAt
      state.lastFailureAt = null
      recordOutcome('compacted')
      return { attempted: true, compacted: true, reason }
    } catch (error) {
      state.lastFailureAt = this.now()
      recordOutcome('failed')
      this.deps.warn?.('Antigravity auto-compaction failed; degrading to normal flow', {
        sessionId,
        reason,
        phase,
        error: error instanceof Error ? error.message : String(error)
      })
      return { attempted: true, compacted: false, reason }
    }
  }

  private getOrCreate(sessionId: string): SessionState {
    let state = this.states.get(sessionId)
    if (!state) {
      state = emptyState()
      this.states.set(sessionId, state)
    }
    return state
  }
}
