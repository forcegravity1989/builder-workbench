import { isAgentSessionContextClear } from '../../../shared/agent-session/conversation-context/agent-session-context-clear'
import { isRootAgentJournalItem } from '../../../shared/agent-session/journal/agent-session-journal-producer'
import { rootAssistantProse } from '../../../shared/agent-session/requests/structured-agent-session-assistant-prose'
import { redactString } from '../../../shared/observability/redactor'
import { structuredAgentSessionSendTurn } from '../../../shared/structured-agent-session-send-turn'
import type { JournalSqlReads } from '../../native-chat/agent-session-journal/journal-sql-reads'
import type { BotRunSend } from '../bot-run-turn-watch'
import { withoutAttachments } from './welink-business'
import type { ChatTurn } from './welink-chat-routing'

export async function turnProgress(
  journal: Pick<JournalSqlReads, 'runningTurn' | 'operationWindow'>,
  sessionId: string,
  question: ChatTurn,
  mainSends: ReadonlyMap<BotRunSend, ChatTurn>
) {
  const running = await journal.runningTurn({ root: true })
  if (!running) {
    return { kind: 'idle' } as const
  }
  const turnItemId = running.item.itemId
  const unavailable = { kind: 'unavailable' } as const
  const candidates = [...mainSends].filter(
    ([send, turn]) =>
      send.sessionId === sessionId &&
      turn.toolSessionId === question.toolSessionId &&
      turn.welinkSessionId === question.welinkSessionId &&
      turn.groupId === question.groupId &&
      (question.groupId === null
        ? turn.sender.trim() === question.sender.trim()
        : !question.mode.parallel || turn.sender === question.sender)
  )
  if (!candidates.length) {
    return unavailable
  }
  // Use the same ownership proof as final reply delivery. A queued send may not be
  // the opener, and desktop input can make a running turn private to the native chat.
  const { snapshot } = await journal.operationWindow({
    operationIds: candidates.map(([send]) => send.clientMessageId),
    withoutToolOutput: true
  })
  const owner = candidates.find(([send]) => {
    const placed = structuredAgentSessionSendTurn(snapshot, send)
    return placed.kind === 'turn' && placed.itemId === turnItemId && placed.turn.state === 'running'
  })
  if (!owner) {
    return unavailable
  }
  // Take the original question before the gateway added history or local attachment paths.
  const task = redactString(withoutAttachments(owner[1].text), 'server').slice(0, 2000)
  const progress: string[] = []
  const recentTools: { name: string; state: string }[] = []
  let calls = 0
  for (const item of snapshot.items) {
    if (!isRootAgentJournalItem(item)) {
      continue
    }
    const { body, turnScope } = item
    if (turnScope?.kind !== 'turn' || turnScope.turnItemId !== turnItemId) {
      continue
    }
    if (isAgentSessionContextClear(body)) {
      return unavailable
    }
    if (body.kind === 'message' && body.role === 'assistant') {
      const blocks = body.blocks.filter(
        (block) => block.type === 'text' && !block.providerFrame && !block.presentation
      )
      const text = rootAssistantProse({ ...item, body: { ...body, blocks } }).trim()
      if (text) {
        progress.push(redactString(text, 'server').slice(-1200))
        if (progress.length > 4) {
          progress.shift()
        }
      }
    } else if (body.kind === 'tool-call') {
      calls++
      const name = /^[\w.:-]{1,80}$/.test(body.name) ? body.name : 'tool'
      recentTools.push({ name, state: body.endedAs ?? body.state })
      if (recentTools.length > 8) {
        recentTools.shift()
      }
    }
  }
  if (
    !mainSends.has(owner[0]) ||
    (await journal.runningTurn({ root: true }))?.item.itemId !== turnItemId
  ) {
    return unavailable
  }
  return { kind: 'live', snapshot: { task, progress, calls, recentTools } } as const
}
