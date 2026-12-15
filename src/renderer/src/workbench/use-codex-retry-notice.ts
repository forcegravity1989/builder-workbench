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

// All open panes share the same short-lived snapshot. Never read the diagnostics history.
let snapshot: { expires: number; rows: Promise<CodexOptimizerRetry[]> } | undefined

function activeRetries(): Promise<CodexOptimizerRetry[]> {
  const now = performance.now()
  if (!snapshot || snapshot.expires <= now) {
    snapshot = {
      expires: now + 1500,
      rows: window.api.codexRequestOptimizer.retries().catch(() => [])
    }
  }
  return snapshot.rows
}

function useProxyRetry(sessionId: string | null, turnId: string | null, startedAt: number | null) {
  const [waiting, setWaiting] = useState<string | null>(null)
  const key = sessionId && turnId && JSON.stringify([sessionId, turnId])
  useEffect(() => {
    if (!key || isPairedWebClientWindow() || window.api.platform.get().platform !== 'win32') {
      return
    }
    let cancelled = false
    const check = async () => {
      const active = await activeRetries()
      if (cancelled) {
        return
      }
      const found = active.some(
        (row) => row.sessionId === sessionId && row.turn === turnId && row.elapsedMs >= noticeDelay
      )
      setWaiting(found ? key : null)
      timer = window.setTimeout(check, 2000)
    }
    let timer = window.setTimeout(check, Math.max(0, (startedAt ?? 0) + noticeDelay - Date.now()))
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [sessionId, turnId, key, startedAt])
  return waiting === key ? key : null
}

function currentRetry(
  session: Session,
  items: readonly AgentJournalRenderItem[]
): AgentJournalRenderItem | undefined {
  const scope = runningStructuredAgentSessionTurnScope({ items, latestTurn: session.latestTurn })
  if (scope.kind !== 'turn') {
    return
  }
  // The transcript folds attempts. Keep the first timestamp until the root agent makes progress.
  let first: AgentJournalRenderItem | undefined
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
      break
    }
  }
  return first
}

export function useWorkbenchCodexRetryNotice(
  sessionId: string | null,
  session: Session,
  items: readonly AgentJournalRenderItem[]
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
  const proxyKey = useProxyRetry(
    current ? sessionId : null,
    session.turnId,
    session.workingStartedAt
  )
  const first = current ? currentRetry(session, items) : undefined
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

  if (proxyKey) {
    return {
      key: proxyKey,
      kind: 'host',
      tone: 'muted',
      text: t(
        'codexRetry.proxy',
        'Proxy authentication failed (407). Request optimization is retrying. You can wait or stop this turn. If this persists, check your proxy credentials and region.'
      )
    }
  }
  return key && elapsed === key
    ? {
        key,
        kind: 'host',
        tone: 'muted',
        text: t(
          'codexRetry.waiting',
          'Codex is still retrying. You can wait or stop this turn. If you keep seeing 407, check your proxy credentials and region.'
        )
      }
    : null
}
