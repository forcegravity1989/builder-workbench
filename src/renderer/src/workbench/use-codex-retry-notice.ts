import type { NativeChatHandOff } from '@/components/native-chat/pane/actions/use-native-chat-hand-off'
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
const waitingLimit = 10_000

function useActiveRequest(
  sessionId: string | null,
  turnId: string | null,
  startedAt: number | null,
  progressId?: string
) {
  const key = sessionId && turnId && JSON.stringify([sessionId, turnId, startedAt, progressId])
  const [snapshot, setSnapshot] = useState<{ key: string; row: CodexOptimizerRetry | null } | null>(
    null
  )
  useEffect(() => {
    setSnapshot(null)
    if (!key || isPairedWebClientWindow() || window.api.platform.get().platform !== 'win32') {
      return
    }
    let cancelled = false
    let expiry: number | undefined
    let waitingExpiry: number | undefined
    const loseProgress = () => {
      setSnapshot((previous) =>
        previous?.key === key &&
        previous.row?.phase === 'summary' &&
        previous.row.elapsedMs >= noticeDelay
          ? { key, row: null }
          : previous?.row
            ? null
            : previous
      )
    }
    // A retry may replace the attempt between polls. Keep the clock, never stale progress.
    let summaryStart: number | undefined
    const check = async () => {
      const sent = performance.now()
      const active = await window.api.codexRequestOptimizer.retries().catch(() => [])
      if (cancelled) {
        return
      }
      const matches = active.filter((row) => row.sessionId === sessionId && row.turn === turnId)
      const row = matches.length === 1 ? matches[0] : undefined
      const remaining = sent + staleAfter - performance.now()
      if (row && remaining > 0) {
        window.clearTimeout(expiry)
        window.clearTimeout(waitingExpiry)
        if (row.phase === 'summary') {
          summaryStart = Math.min(summaryStart ?? Infinity, sent - row.elapsedMs)
          waitingExpiry = window.setTimeout(
            () => setSnapshot(null),
            remaining + waitingLimit - staleAfter
          )
          setSnapshot({ key, row: { ...row, elapsedMs: sent - summaryStart } })
        } else {
          if (row.phase === 'forward') {
            summaryStart = undefined
          }
          setSnapshot({ key, row })
        }
        expiry = window.setTimeout(loseProgress, remaining)
      } else {
        loseProgress()
      }
      timer = window.setTimeout(check, pollInterval)
    }
    let timer = window.setTimeout(check, Math.max(0, (startedAt ?? 0) + noticeDelay - Date.now()))
    return () => {
      cancelled = true
      window.clearTimeout(timer)
      window.clearTimeout(expiry)
      window.clearTimeout(waitingExpiry)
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
  let progressId: string | undefined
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
      first = item
    } else if (body.kind !== 'status' || !body.providerFrame || body.text || body.failure) {
      progressId = item.itemId
      break
    }
  }
  return { first, progressId }
}

export function useWorkbenchCodexRetryNotice(
  sessionId: string | null,
  session: Session,
  items: readonly AgentJournalRenderItem[],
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
    retry?.progressId
  )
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

  if (active && !active.row) {
    return {
      key: active.key,
      kind: 'host',
      tone: 'muted',
      text: t('codexRetry.summaryWaiting', 'Waiting for a summary progress update…')
    }
  }
  if (active?.row) {
    const { phase, completed, elapsedMs, attemptId } = active.row
    // The SDK retry in the transcript predates this live attempt.
    if (phase === 'forward' || elapsedMs < noticeDelay) {
      return null
    }
    const notice = {
      key: phase === 'summary' ? active.key : JSON.stringify([active.key, attemptId, phase]),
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
    const { rebuildReason, coveredItems, inputItems } = active.row
    const coverage =
      coveredItems !== undefined &&
      inputItems !== undefined &&
      inputItems > 0 &&
      coveredItems <= inputItems
        ? { coveredItems, inputItems }
        : null
    let text: string
    if (rebuildReason) {
      const reason = t(
        `codexRetry.${rebuildReason}`,
        {
          missing: 'No history summary was found',
          expired: 'The history summary has expired',
          corrupt: 'The history summary is damaged',
          unmatched: 'The summarized history could not be located',
          legacy: 'The previous summary could not be verified after the upgrade',
          unavailable: 'The summary cache is temporarily unavailable'
        }[rebuildReason]
      )
      text = coverage
        ? t(
            'codexRetry.rebuildCoverage',
            '{{reason}}. Rebuilding history automatically. The summary covers {{coveredItems}} / {{inputItems}} history items.',
            { reason, ...coverage }
          )
        : coveredItems
          ? t(
              'codexRetry.rebuildProgress',
              '{{reason}}. Rebuilding history automatically. Items processed: {{coveredItems}}.',
              { reason, coveredItems }
            )
          : t('codexRetry.rebuild', '{{reason}}. Rebuilding history automatically.', { reason })
    } else {
      text = coverage
        ? t(
            'codexRetry.summaryCoverage',
            'The summary covers {{coveredItems}} / {{inputItems}} history items. You can wait or stop this turn.',
            coverage
          )
        : completed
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
    if (!turnId || !handOff.available || !session.canStop) {
      return { ...notice, text }
    }
    return {
      ...notice,
      text,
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
  return key && elapsed === key
    ? {
        key,
        kind: 'host',
        tone: 'muted',
        text: t('codexRetry.waiting', 'Codex is still retrying. You can wait or stop this turn.')
      }
    : null
}
