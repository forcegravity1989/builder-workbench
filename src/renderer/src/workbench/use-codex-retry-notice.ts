import type { NativeChatHandOff } from '@/components/native-chat/pane/actions/use-native-chat-hand-off'
import { readStructuredAgentSessionConversationOutline } from '@/runtime/native-chat/journal/structured-agent-session-journal-reads'
import { agentSessionContextFloorSequence } from '../../../shared/agent-session/conversation-context/agent-session-context-clear'
import type { RuntimeClientTarget } from '../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { useEffect, useState } from 'react'
import { isPairedWebClientWindow } from '@/app-shell/chrome/desktop-window-chrome'
import type { NativeChatComposerNotice } from '@/components/native-chat/composer/controls/native-chat-composer-notice'
import type { useStructuredAgentSession } from '@/components/native-chat/session/structured/use-structured-agent-session'
import { useTranslate } from '@/i18n/use-translate'
import { isRootAgentJournalItem } from '../../../shared/agent-session/journal/agent-session-journal-producer'
import type { AgentJournalRenderItem } from '../../../shared/agent-session/journal/agent-session-journal-types'
import { runningStructuredAgentSessionTurnScope } from '../../../shared/agent-session/view/structured-agent-session-live-turn'
import type { CodexOptimizerRetry } from '../../../shared/workbench/codex-request-optimizer'
import { isWorkbenchShell } from './is-workbench-shell'

type Session = ReturnType<typeof useStructuredAgentSession>
const noticeDelay = 60_000
const pollInterval = 2_000
const staleAfter = 4_000

function useActiveRequest(
  sessionId: string | null,
  turnId: string | null,
  startedAt: number | null,
  latestRetry?: AgentJournalRenderItem
) {
  const key =
    sessionId &&
    turnId &&
    JSON.stringify([sessionId, turnId, startedAt, latestRetry?.itemId, latestRetry?.observedAt])
  const [snapshot, setSnapshot] = useState<{ key: string; row: CodexOptimizerRetry } | null>(null)
  useEffect(() => {
    setSnapshot(null)
    if (!key || isPairedWebClientWindow() || window.api.platform.get().platform !== 'win32') {
      return
    }
    let cancelled = false
    let expiry: number | undefined
    // A session or SDK retry change needs a new signed snapshot, even for the same turn.
    const check = async () => {
      const sent = performance.now()
      const active = await window.api.codexRequestOptimizer.retries().catch(() => [])
      if (cancelled) {
        return
      }
      window.clearTimeout(expiry)
      const matches = active.filter((row) => row.sessionId === sessionId && row.turn === turnId)
      const row = matches.length === 1 ? matches[0] : undefined
      const remaining = sent + staleAfter - performance.now()
      if (row && remaining > 0) {
        setSnapshot({ key, row })
        expiry = window.setTimeout(() => setSnapshot(null), remaining)
      } else {
        setSnapshot(null)
      }
      timer = window.setTimeout(check, pollInterval)
    }
    let timer = window.setTimeout(check, Math.max(0, (startedAt ?? 0) + noticeDelay - Date.now()))
    return () => {
      cancelled = true
      window.clearTimeout(timer)
      window.clearTimeout(expiry)
    }
  }, [sessionId, turnId, key, startedAt])
  return snapshot?.key === key ? snapshot : null
}

function currentRetry(session: Session, items: readonly AgentJournalRenderItem[]) {
  const scope = runningStructuredAgentSessionTurnScope({ items, latestTurn: session.latestTurn })
  if (scope.kind !== 'turn') {
    return
  }
  // The transcript folds attempts. Keep the first timestamp until the root agent makes progress.
  let first: AgentJournalRenderItem | undefined
  let latest: AgentJournalRenderItem | undefined
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i]!
    if (item.itemId === scope.turnItemId) {
      break
    }
    if (
      !isRootAgentJournalItem(item) ||
      item.turnScope?.kind !== 'turn' ||
      item.turnScope.turnItemId !== scope.turnItemId
    ) {
      continue
    }
    const { body } = item
    if (body.kind === 'status' && body.failure?.kind === 'providerRetrying') {
      latest ??= item
      first = item
    } else if (body.kind !== 'status' || !body.providerFrame || body.text || body.failure) {
      break
    }
  }
  return { first, latest }
}

function useRebuildTurnCount(
  target: RuntimeClientTarget,
  sessionId: string | null,
  session: Session,
  key: string | null
) {
  const [count, setCount] = useState<{ key: string; turns: number } | null>(null)
  const { epoch } = session
  const floor = agentSessionContextFloorSequence(session.contextFloor, epoch)
  useEffect(() => {
    setCount(null)
    if (!key || !epoch || !sessionId) {
      return
    }
    let disposed = false
    // The rendered page may omit older turns. Count each human turn once, including its steers.
    void readStructuredAgentSessionConversationOutline(target, sessionId).then(
      (outline) => {
        if (
          disposed ||
          !outline?.humanMessagesOnly ||
          outline.sessionId !== sessionId ||
          outline.cursor.epoch !== epoch ||
          outline.omittedEntries
        ) {
          return
        }
        const turns = new Set(
          outline.entries
            .filter((entry) => entry.sequence > floor)
            .map((entry) => entry.turnKey ?? entry.itemId)
        ).size
        setCount({ key, turns })
      },
      () => {
        /* Keep the standard progress notice without a reliable count. */
      }
    )
    return () => {
      disposed = true
    }
  }, [key, target, epoch, sessionId, floor])
  return count?.key === key ? count.turns : 0
}

export function useWorkbenchCodexRetryNotice(
  sessionId: string | null,
  session: Session,
  items: readonly AgentJournalRenderItem[],
  target: RuntimeClientTarget,
  handOff: NativeChatHandOff
): NativeChatComposerNotice | null {
  const t = useTranslate()
  const current =
    isWorkbenchShell() &&
    sessionId &&
    session.readCurrent &&
    session.isWorking &&
    session.turnId &&
    !session.stopPressed &&
    !session.prompts.length
  const retry = current ? currentRetry(session, items) : undefined
  const active = useActiveRequest(
    current ? sessionId : null,
    session.turnId,
    session.workingStartedAt,
    retry?.latest
  )
  const rebuilding =
    active?.row.phase === 'summary' &&
    active.row.rebuildReason &&
    active.row.elapsedMs >= noticeDelay &&
    handOff.available &&
    session.canStop
  const turns = useRebuildTurnCount(target, sessionId, session, rebuilding ? active.key : null)
  const first = retry?.first
  const key = first
    ? JSON.stringify([sessionId, session.turnId, first.itemId, first.observedAt])
    : null
  const [elapsed, setElapsed] = useState<string | null>(null)
  const due = first && first.observedAt + noticeDelay
  useEffect(() => {
    if (due === undefined || !key || key === elapsed) {
      return
    }
    const timer = window.setTimeout(() => setElapsed(key), Math.max(0, due - Date.now()))
    return () => window.clearTimeout(timer)
  }, [due, key, elapsed])

  if (active) {
    const { phase, completed, elapsedMs, attemptId } = active.row
    // The SDK retry in the transcript predates this live attempt.
    if (phase === 'forward' || elapsedMs < noticeDelay) {
      return null
    }
    const notice = {
      key: JSON.stringify([active.key, attemptId, phase]),
      kind: 'host',
      tone: 'muted'
    } as const
    if (phase === 'proxy') {
      return {
        ...notice,
        text: t(
          'codexRetry.proxy',
          'Proxy authentication failed (407). Request optimization is retrying. You can wait or stop this turn. If this persists, check your proxy credentials and region.'
        )
      }
    }
    if (phase === 'queue') {
      return {
        ...notice,
        text: t('codexRetry.queue', 'Your request is queued. You can wait or stop this turn.')
      }
    }
    const { turnId } = session
    const reason = active.row.rebuildReason
    if (rebuilding && reason && turnId && turns >= 300) {
      return {
        ...notice,
        text: t(
          'codexRetry.rebuild',
          '{{turns}} turns. {{reason}}. Rebuilding the history. Summaries completed: {{completed}}.',
          {
            turns,
            completed,
            reason: t(
              `codexRetry.${reason}`,
              {
                missing: 'No history summary was found',
                expired: 'The history summary has expired',
                corrupt: 'The history summary is damaged',
                unmatched: 'The summarized history could not be located',
                legacy: 'The previous summary could not be verified after the upgrade',
                unavailable: 'The summary cache is temporarily unavailable'
              }[reason]
            )
          }
        ),
        action: {
          label: t('codexRetry.handoff', 'Stop and continue in a new chat'),
          disabled: handOff.preparing,
          onClick: () => {
            const cancel = session.captureTurnCancel(turnId)
            handOff.stopAndContinue(async () => {
              const result = await cancel()
              return (
                !!result &&
                typeof result === 'object' &&
                'cancelled' in result &&
                result.cancelled === true &&
                'exitConfirmed' in result &&
                result.exitConfirmed === true &&
                'turnId' in result &&
                result.turnId === turnId
              )
            })
          }
        }
      }
    }
    return {
      ...notice,
      text: completed
        ? t(
            'codexRetry.progress',
            'Summarizing your conversation in sections. Summaries completed so far: {{completed}}. You can wait or stop this turn.',
            { completed }
          )
        : t(
            'codexRetry.summary',
            'Summarizing your conversation in sections. You can wait or stop this turn.'
          )
    }
  }
  return key && elapsed === key
    ? {
        key,
        kind: 'host',
        tone: 'muted',
        text: t('codexRetry.waiting', 'Codex is still retrying. You can wait or stop this turn.')
      }
    : null
}
