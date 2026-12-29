import { readAgentJournalTurn } from '../../../shared/agent-session/lifecycle/records/agent-session-turn-record'
import { isAgentSessionContextClear } from '../../../shared/agent-session/conversation-context/agent-session-context-clear'
import { isRootAgentJournalItem } from '../../../shared/agent-session/journal/agent-session-journal-producer'
import type { AgentSessionJournalReads } from '../../native-chat/agent-session-journal/journal-reads'

type JournalHost = {
  journalReads(sessionId: string): Promise<Pick<AgentSessionJournalReads, 'visitItems'>>
}

/** Keep partial main-turn output out of the side chat. The native fork still checks
 * the selected checkpoint against the current context and provider capabilities. */
export async function sidePoint(host: JournalHost, sessionId: string): Promise<string | null> {
  const journal = await host.journalReads(sessionId)
  const completed = new Set<string>()
  const replies: { itemId: string; turnItemId: string }[] = []
  await journal.visitItems(
    { kinds: ['message', 'turn', 'status'], outputs: 'preview' },
    (itemId, _sequence, body, linkage) => {
      if (!isRootAgentJournalItem(linkage)) {
        return
      }
      if (isAgentSessionContextClear(body)) {
        completed.clear()
        replies.length = 0
      } else if (readAgentJournalTurn(body)?.state === 'completed') {
        completed.add(itemId)
      } else if (
        body.kind === 'message' &&
        body.role === 'assistant' &&
        linkage.turnScope?.kind === 'turn'
      ) {
        replies.push({ itemId, turnItemId: linkage.turnScope.turnItemId })
      }
    }
  )
  return replies.findLast((reply) => completed.has(reply.turnItemId))?.itemId ?? null
}
