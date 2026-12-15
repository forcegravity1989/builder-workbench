import { useEffect, useState } from 'react'
import type { NativeChatComposerNotice } from '@/components/native-chat/composer/controls/native-chat-composer-notice'
import type { useStructuredAgentSession } from '@/components/native-chat/session/structured/use-structured-agent-session'
import { useTranslate } from '@/i18n/use-translate'
import { isRootAgentJournalItem } from '../../../shared/agent-session/journal/agent-session-journal-producer'
import type { AgentJournalRenderItem } from '../../../shared/agent-session/journal/agent-session-journal-types'
import { runningStructuredAgentSessionTurnScope } from '../../../shared/agent-session/view/structured-agent-session-live-turn'
import { isWorkbenchShell } from './is-workbench-shell'

type Session = ReturnType<typeof useStructuredAgentSession>

function currentRetry(
  session: Session,
  items: readonly AgentJournalRenderItem[]
): AgentJournalRenderItem | undefined {
  if (
    !session.readCurrent ||
    !session.isWorking ||
    !session.turnId ||
    session.stopPressed ||
    session.prompts.length
  ) {
    return
  }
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
  const first = isWorkbenchShell() && sessionId ? currentRetry(session, items) : undefined
  const key = first
    ? JSON.stringify([sessionId, session.turnId, first.itemId, first.observedAt])
    : null
  const [elapsed, setElapsed] = useState<string | null>(null)
  const due = first && first.observedAt + 60_000
  useEffect(() => {
    if (due === undefined || !key || key === elapsed) {
      return
    }
    const timer = window.setTimeout(() => setElapsed(key), Math.max(0, due - Date.now()))
    return () => window.clearTimeout(timer)
  }, [due, key, elapsed])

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
