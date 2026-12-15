// Host wiring for Antigravity auto-compaction: reads persisted journal latest-turn usage
// (since ACP/Antigravity persists contextUsage on journal turn rows rather than ephemeral
// setContextUsage) and awaits actual `/compact` turn settlement rather than handover.

import type { AgentSessionLatestTurn } from '../../shared/agent-session/agent-session-wire'
import type { AgentSessionContextUsage } from '../../shared/agent-session/conversation-context/agent-session-context-usage'
import { onAntigravityRelayTelemetry } from './antigravity-gzip-relay'
import {
  AntigravityAutoCompactCoordinator,
  type AntigravityAutoCompactDeps,
  type AntigravityLatestTurnContextUsage
} from './antigravity-auto-compact'

export const DEFAULT_ANTIGRAVITY_COMPACTION_SETTLE_TIMEOUT_MS = 120_000

export type AntigravityHostWorkSnapshot = {
  activeTurnId: () => string | null
  working: () => boolean
  owesAnySend: () => boolean
  publishedLatestTurn: (latest: AgentSessionLatestTurn | null) => AgentSessionLatestTurn | null
}

export type AntigravityHostTurnCompletionSubscriber = {
  id: string
  sessionId?: string
  includeHeld?: boolean
  emit: (event: {
    type: string
    completion?: { sessionId: string; turnId?: string; outcome: string }
  }) => void
  onClosed?: (sessionId: string) => void
}

export function createAntigravityLatestTurnContextUsageReader(input: {
  readCurrentWork: (sessionId: string) => Promise<AntigravityHostWorkSnapshot | null>
  readCurrentWorkAtRest?: (sessionId: string) => Promise<AntigravityHostWorkSnapshot | null>
  hasSessionRecord?: (sessionId: string) => boolean
}): (sessionId: string) => Promise<AntigravityLatestTurnContextUsage | null> {
  return async (sessionId) => {
    try {
      let work = await input.readCurrentWork(sessionId)
      if (!work && input.readCurrentWorkAtRest && (input.hasSessionRecord?.(sessionId) ?? true)) {
        work = await input.readCurrentWorkAtRest(sessionId)
      }
      const turn = work?.publishedLatestTurn(null)?.turn
      if (!turn?.contextUsage) {
        return null
      }
      return { turnId: turn.turnId, contextUsage: turn.contextUsage }
    } catch {
      return null
    }
  }
}

export function createAntigravityCompactionSettlementWaiter(input: {
  readCurrentWork: (sessionId: string) => Promise<AntigravityHostWorkSnapshot | null>
  observeJournalPublications: (sessionId: string, observer: () => void) => () => void
  subscribeTurnCompletions: (subscriber: AntigravityHostTurnCompletionSubscriber) => () => void
  timeoutMs?: number
}): (sessionId: string, clientOperationId: string) => Promise<boolean> {
  const timeoutMs = input.timeoutMs ?? DEFAULT_ANTIGRAVITY_COMPACTION_SETTLE_TIMEOUT_MS
  return (sessionId, clientOperationId) =>
    new Promise<boolean>((resolve) => {
      const compactTurnId = `compact:${clientOperationId}`
      let done = false
      let stopTurns: () => void = () => undefined
      let stopJournal: () => void = () => undefined
      let timer: ReturnType<typeof setTimeout> | undefined

      const finish = (settled: boolean): void => {
        if (done) {
          return
        }
        done = true
        if (timer !== undefined) {
          clearTimeout(timer)
        }
        stopTurns()
        stopJournal()
        resolve(settled)
      }

      const checkWork = async (): Promise<void> => {
        if (done) {
          return
        }
        try {
          const work = await input.readCurrentWork(sessionId)
          if (done) {
            return
          }
          if (!work) {
            finish(false)
            return
          }
          if (work.activeTurnId() === compactTurnId) {
            return
          }
          const latestTurn = work.publishedLatestTurn(null)?.turn ?? null
          if (latestTurn?.turnId === compactTurnId) {
            if (latestTurn.state === 'running') {
              return
            }
            finish(latestTurn.state === 'completed' && latestTurn.outcome === 'success')
            return
          }
          if (!work.working() && !work.owesAnySend()) {
            finish(false)
          }
        } catch {
          // Ignore transient read errors; timeout bounds the wait.
        }
      }

      stopTurns = input.subscribeTurnCompletions({
        id: `antigravity-auto-compact-settle:${clientOperationId}`,
        sessionId,
        includeHeld: true,
        emit: (event) => {
          if (
            event.type === 'completion' &&
            event.completion?.sessionId === sessionId &&
            event.completion.turnId === compactTurnId
          ) {
            finish(event.completion.outcome === 'success')
          }
        },
        onClosed: (closedSessionId) => {
          if (closedSessionId === sessionId) {
            finish(false)
          }
        }
      })

      stopJournal = input.observeJournalPublications(sessionId, () => {
        void checkWork()
      })

      timer = setTimeout(() => {
        finish(false)
      }, timeoutMs)
      timer.unref?.()

      // Check immediately in case compaction already settled before subscriptions attached.
      void checkWork()
    })
}

export function bindAntigravityAutoCompactHost(input: {
  deps: AntigravityAutoCompactDeps
  subscribeContextUsage: (
    listener: (sessionId: string, usage: AgentSessionContextUsage | null) => void
  ) => () => void
  subscribeTurnCompletions: (listener: AntigravityHostTurnCompletionSubscriber) => () => void
}): {
  beforeUserSend: (sessionId: string) => Promise<void>
  dispose: () => void
} {
  const coordinator = new AntigravityAutoCompactCoordinator(input.deps)
  const stopUsage = input.subscribeContextUsage((sessionId, usage) => {
    coordinator.observeContextUsage(sessionId, usage)
  })
  const stopRelay = onAntigravityRelayTelemetry((event) => {
    coordinator.observeRelayTelemetry(event)
  })
  const stopTurns = input.subscribeTurnCompletions({
    id: 'antigravity-auto-compact',
    emit: (event) => {
      if (
        event.type === 'completion' &&
        event.completion?.outcome === 'success' &&
        !event.completion.turnId?.startsWith('compact:')
      ) {
        void coordinator.maybeCompact(event.completion.sessionId, 'turn-end')
      }
    }
  })
  return {
    beforeUserSend: async (sessionId: string) => {
      await coordinator.maybeCompact(sessionId, 'before-send')
    },
    dispose: () => {
      stopUsage()
      stopRelay()
      stopTurns()
    }
  }
}
