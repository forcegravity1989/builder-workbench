import { expect, it } from 'vitest'
import type { AgentJournalRenderItem } from '../../../shared/agent-session/journal/agent-session-journal-types'
import { sidePoint } from './welink-side-point'

it('forks through the latest completed root reply in the current context only', async () => {
  const rows: AgentJournalRenderItem[] = []
  function append(
    itemId: string,
    body: AgentJournalRenderItem['body'],
    turnItemId?: string,
    agentId?: string
  ) {
    rows.push({
      itemId,
      body,
      revision: 1,
      observedAt: 0,
      sequence: rows.length + 1,
      ...(agentId ? { agentId } : {}),
      ...(turnItemId ? { turnScope: { kind: 'turn', turnItemId } } : {})
    })
  }
  const point = () =>
    sidePoint(
      {
        async journalReads() {
          return {
            async visitItems(_filter, visit) {
              for (const row of rows) {
                visit(row.itemId, row.sequence, row.body, row, row)
              }
            }
          }
        }
      },
      'main'
    )
  const reply = { kind: 'message', role: 'assistant' } as const
  append('done', { kind: 'turn', turnId: 'native', state: 'completed' })
  append('first', { ...reply, blocks: [] }, 'done')
  append('final', { ...reply, blocks: [] }, 'done')
  append('child', { ...reply, blocks: [] }, 'done', 'subagent')
  append('busy', { kind: 'turn', turnId: 'active', state: 'running' })
  append('partial', { ...reply, blocks: [] }, 'busy')
  expect(await point()).toBe('final')
  append('clear', {
    kind: 'status',
    text: '',
    contextClear: { operationId: 'reset', afterFence: 1, clearedAt: 10 }
  })
  expect(await point()).toBeNull()
})
