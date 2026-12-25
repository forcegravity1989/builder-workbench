import { expect, it } from 'vitest'
import type { AgentSessionRecord } from '../../../../shared/agent-session/lifecycle/agent-session-record'
import type { AgentChildWorkView } from '../../../../shared/agent-status/child-work/agent-status-child-work-view'
import type { AgentSessionJournal } from '../../agent-session-journal/journal-store'
import { conversationCommandBlocked } from './structured-conversation-command-admission'

function makeContext(liveFence: number | null, hasUnsettledDock = false) {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: conversationCommandBlocked reads only readWork, adapter.backgroundTaskStops, and hasUnsettledWorkerDockDispatches.
  const journal = {} as AgentSessionJournal
  return {
    sessionId: 'session-1',
    fence: 1,
    journal,
    adapter: {
      backgroundTaskStops: () => ({ supportsTaskStop: true, supportsStopAll: false })
    },
    hasUnsettledWorkerDockDispatches: () => hasUnsettledDock,
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: supplies the exact state fields conversationCommandBlocked inspects.
    readWork: (async () => ({
      state: {
        liveFence,
        activeTurn: null,
        commandAdmission: {
          promptPending: false,
          owesSend: false,
          handoverOwesSend: false
        }
      }
    })) as unknown as NonNullable<Parameters<typeof conversationCommandBlocked>[0]['readWork']>
  }
}

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: conversationCommandBlocked checks only rewind and lease handoff fields.
const record = { lease: {} } as AgentSessionRecord

function childView(state: AgentChildWorkView['state'], stoppable = false): AgentChildWorkView {
  return {
    id: `child-${state}`,
    providerId: `prov-${state}`,
    kind: 'command',
    state,
    membership: 'live',
    firstObservedAt: 1,
    observedAt: 2,
    stoppable,
    invocation: { invocationId: `inv-${state}`, generation: 1 }
  }
}

it('blocks /clear on unsettled worker dispatches and active or unverifiable child work while allowing /clear once work is settled or proven blocked', async () => {
  const ctx = makeContext(1, false)

  const activeBlocked = await conversationCommandBlocked(ctx, record, {
    views: [childView('working', true)],
    open: true
  })
  expect(activeBlocked).toMatchObject({
    code: 'agent_session_operation_invalid',
    details: { reason: 'backgroundTasksRunning' }
  })

  const unverifiableBlocked = await conversationCommandBlocked(ctx, record, {
    views: [childView('unverifiable')],
    open: true
  })
  expect(unverifiableBlocked).toMatchObject({
    code: 'agent_session_operation_invalid',
    details: { reason: 'backgroundTasksRunning' }
  })

  const unsettledDockBlockedAtRest = await conversationCommandBlocked(
    makeContext(null, true),
    record,
    { views: [], open: false },
    'at-rest'
  )
  expect(unsettledDockBlockedAtRest).toMatchObject({
    code: 'agent_session_operation_invalid',
    details: { reason: 'workerTaskOpen' }
  })

  const provenFailedAllowed = await conversationCommandBlocked(ctx, record, {
    views: [childView('blocked')],
    open: true
  })
  expect(provenFailedAllowed).toBeNull()

  const atRestAllowed = await conversationCommandBlocked(
    ctx,
    record,
    { views: [childView('working', true)], open: true },
    'at-rest'
  )
  expect(atRestAllowed).toBeNull()
})
