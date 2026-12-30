import { onTestFinished } from 'vitest'
import type { WelinkBotDriverDeps } from './welink-bot-driver'
import type {
  AgentJournalMessageItem,
  AgentJournalRenderItem
} from '../../../shared/agent-session/journal/agent-session-journal-types'
import { agentJournalSubmissionKey } from '../../../shared/agent-session/journal/agent-session-journal-item-key'
import { previewJournalReads } from '../../native-chat/agent-session-journal/journal-preview-rows.test-support'
import {
  messageFixture,
  target
} from '../../native-chat/agent-session-journal/journal-sql-message.test-fixture'
import { insertJournalDomainImportedSubmission } from '../../native-chat/agent-session-journal/journal-domain-import-submissions'

export function installJournal(deps: WelinkBotDriverDeps) {
  const { db, seedItem } = messageFixture()
  onTestFinished(() => db.close())
  const reads = previewJournalReads(db)
  type Host = NonNullable<ReturnType<WelinkBotDriverDeps['sessionHost']>>
  const host: Pick<Host, 'journalReads'> = { journalReads: async () => reads }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: Only the side-question path uses the injected host.
  deps.sessionHost = () => host as Host
  let sequence = 0
  function append(
    itemId: string,
    body: AgentJournalRenderItem['body'],
    turnItemId?: string,
    agentId?: string
  ) {
    const item: AgentJournalRenderItem = {
      itemId,
      body,
      sequence: ++sequence,
      revision: 1,
      observedAt: 0,
      ...(agentId ? { agentId } : {}),
      ...(turnItemId ? { turnScope: { kind: 'turn', turnItemId } } : {})
    }
    seedItem(item)
  }
  function submit(clientMessageId: string, text: string, turn?: string) {
    const key = agentJournalSubmissionKey(clientMessageId)
    const body: AgentJournalMessageItem = {
      kind: 'message',
      role: 'user',
      blocks: [{ type: 'text', text }]
    }
    append(key, body, turn)
    insertJournalDomainImportedSubmission(db, target, {
      submission: {
        clientMessageId,
        fence: 1,
        payloadFingerprint: 'f-1',
        dispatchState: 'accepted',
        providerItemId: null,
        reason: null,
        resolvedAt: 1,
        submittedAt: 1,
        submittedSequence: sequence,
        acceptedSequence: sequence,
        origin: 'client'
      },
      sequence,
      index: 0,
      ordinal: sequence,
      candidate: true,
      admittedPersonal: true,
      echoObserved: false,
      admission: {
        body,
        providerHandle: null,
        fence: 1,
        scope: null,
        familyId: null,
        origin: 'client',
        sourceKind: 'user',
        options: null
      },
      handover: null,
      handoverPlace: null,
      carries: [],
      rejection: null,
      presentationMember: false,
      normalizedHandOff: false,
      ended: false
    })
    return key
  }
  function message(
    itemId: string,
    role: 'user' | 'assistant' | 'reasoning',
    text: string,
    turn?: string,
    agentId?: string
  ) {
    append(itemId, { kind: 'message', role, blocks: [{ type: 'text', text }] }, turn, agentId)
  }
  function completed() {
    append('last', { kind: 'turn', turnId: 'last', state: 'completed' })
    message('answer', 'assistant', '旧答案', 'last')
  }
  return { append, message, submit, completed, reads }
}
