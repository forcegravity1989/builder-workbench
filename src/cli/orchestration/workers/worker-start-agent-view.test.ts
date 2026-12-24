import { describe, expect, it } from 'vitest'
import { formatWorkerStart } from './worker-output'
import { WORKER_START_VIEW, type WorkerStartAgentReceipt } from './worker-start-agent-view'

describe('worker-start CLI warning rendering', () => {
  it('preserves sanitized warning alongside lastError in WORKER_START_VIEW and formatWorkerStart', () => {
    const receipt: WorkerStartAgentReceipt = {
      dispatchId: 'ctx_1',
      taskId: 'task_1',
      state: 'failed',
      failedStage: 'dispatch_input',
      lastError:
        'The dispatch preamble was not delivered (providerRejected): Unknown model ID: foo.',
      warning:
        'Antigravity could not find model \x1b[31mfoo\x1b[0m.\nThe user may need to update their Antigravity CLI.'
    }
    const clean =
      'Antigravity could not find model foo. The user may need to update their Antigravity CLI.'
    expect(WORKER_START_VIEW.fields(receipt)).toMatchObject({
      lastError: receipt.lastError,
      warning: clean
    })
    const text = formatWorkerStart(receipt)
    expect(text).toContain(`dispatch_input: ${receipt.lastError}`)
    expect(text).toContain(`Warning: ${clean}`)
  })

  it('renders inheritedRules in JSON fields, default text, and --full output, and omits when absent', () => {
    const withRules: WorkerStartAgentReceipt = {
      dispatchId: 'ctx_2',
      taskId: 'task_2',
      state: 'ready',
      inheritedRules: {
        source: 'alpha-bot/WORKER.md',
        bytes: 412
      }
    }
    const fields = WORKER_START_VIEW.fields(withRules)
    expect(fields.inheritedRules).toEqual({
      source: 'alpha-bot/WORKER.md',
      bytes: 412
    })
    const concise = WORKER_START_VIEW.text!(fields, withRules)
    expect(concise).toContain('inheritedRules=alpha-bot/WORKER.md (412 B)')
    expect(formatWorkerStart(withRules)).toContain(
      'Inherited rules: inheritedRules=alpha-bot/WORKER.md (412 B)'
    )

    const truncated: WorkerStartAgentReceipt = {
      dispatchId: 'ctx_3',
      taskId: 'task_3',
      state: 'ready',
      inheritedRules: {
        source: 'big-bot/WORKER.md',
        bytes: 16415,
        truncated: true
      }
    }
    expect(WORKER_START_VIEW.text!(WORKER_START_VIEW.fields(truncated), truncated)).toContain(
      'inheritedRules=big-bot/WORKER.md (16415 B, truncated)'
    )

    const withoutRules: WorkerStartAgentReceipt = {
      dispatchId: 'ctx_4',
      taskId: 'task_4',
      state: 'ready'
    }
    const emptyFields = WORKER_START_VIEW.fields(withoutRules)
    expect(emptyFields.inheritedRules).toBeUndefined()
    expect(WORKER_START_VIEW.text!(emptyFields, withoutRules)).not.toContain('inheritedRules')
    expect(formatWorkerStart(withoutRules)).not.toContain('Inherited rules:')
  })
})
