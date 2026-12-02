import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  isTerminalLinkActivation,
  isTerminalLinkAltClickActivation,
  isTerminalOwnedLinkGesture
} from '../gestures/terminal-link-activation'

// The Alt+click task gate depends on the workbench task-link router; stub it so the test
// exercises the terminal hit-testing branch, not the real CLI navigation.
const taskLinkMocks = vi.hoisted(() => ({
  workbenchTaskItemLink: vi.fn(),
  openWorkbenchTaskItemLink: vi.fn()
}))
vi.mock('@/workbench/task-item-link-routing', () => ({
  workbenchTaskItemLink: taskLinkMocks.workbenchTaskItemLink,
  openWorkbenchTaskItemLink: taskLinkMocks.openWorkbenchTaskItemLink,
  isWorkbenchRepairIssue: () => false
}))
// Keep the row-building path free of i18n runtime setup; fall back to the provided copy.
vi.mock('@/i18n/i18n', () => ({
  translate: (_key: string, fallback?: string) => fallback ?? _key
}))

import { handleTerminalHttpLink } from './terminal-url-link-hit-testing'
import { buildHttpLinkActions } from '@/lib/browser/navigation/http-link-destinations'

const TASK_URL = 'https://github.com/forcegravity1989/builder-workbench/issues/935'
const PLAIN_URL = 'https://example.com/not-a-task'

function altClickEvent(): MouseEvent {
  return {
    button: 0,
    altKey: true,
    shiftKey: false,
    ctrlKey: false,
    metaKey: false,
    clientX: 10,
    clientY: 10,
    defaultPrevented: false,
    preventDefault: () => {}
  } as unknown as MouseEvent
}

describe('terminal Alt+click activation', () => {
  beforeEach(() => {
    taskLinkMocks.workbenchTaskItemLink.mockReset()
    taskLinkMocks.openWorkbenchTaskItemLink.mockReset()
  })

  it('recognizes Option/Alt + left click but not other modifier combos', () => {
    expect(isTerminalLinkAltClickActivation(altClickEvent())).toBe(true)
    const withCtrl = { ...altClickEvent(), ctrlKey: true } as MouseEvent
    const withMeta = { ...altClickEvent(), metaKey: true } as MouseEvent
    const withShift = { ...altClickEvent(), shiftKey: true } as MouseEvent
    expect(isTerminalLinkAltClickActivation(withCtrl)).toBe(false)
    expect(isTerminalLinkAltClickActivation(withMeta)).toBe(false)
    expect(isTerminalLinkAltClickActivation(withShift)).toBe(false)
    // Alt is deliberately NOT a general owned link gesture: it stays with the terminal.
    expect(isTerminalOwnedLinkGesture(altClickEvent())).toBe(false)
  })

  it('opens a workbench task link on Alt+click and consumes the click', () => {
    taskLinkMocks.workbenchTaskItemLink.mockReturnValue({ kind: 'issue' })

    const handled = handleTerminalHttpLink(TASK_URL, altClickEvent(), { worktreeId: 'wt-1' })

    expect(handled).toBe(true)
    expect(taskLinkMocks.openWorkbenchTaskItemLink).toHaveBeenCalledTimes(1)
    expect(taskLinkMocks.openWorkbenchTaskItemLink).toHaveBeenCalledWith(TASK_URL)
  })

  it('leaves Alt+click on a non-task link to the terminal (not consumed)', () => {
    taskLinkMocks.workbenchTaskItemLink.mockReturnValue(null)

    const handled = handleTerminalHttpLink(PLAIN_URL, altClickEvent(), { worktreeId: 'wt-1' })

    expect(handled).toBe(false)
    expect(taskLinkMocks.openWorkbenchTaskItemLink).not.toHaveBeenCalled()
    expect(isTerminalLinkActivation(altClickEvent())).toBe(false)
  })
})

describe('buildHttpLinkActions rows', () => {
  beforeEach(() => {
    taskLinkMocks.workbenchTaskItemLink.mockReset()
  })

  it('no longer emits an "Open in new tab" secondary row', () => {
    taskLinkMocks.workbenchTaskItemLink.mockReturnValue(null)

    const actions = buildHttpLinkActions({ primary: 'orca', alternate: 'system' }, () => {}, {
      worktreeId: 'wt-1',
      url: PLAIN_URL,
      sourceTabId: 'tab-1'
    })

    expect(actions.secondaryActions ?? []).toHaveLength(0)
    expect(JSON.stringify(actions)).not.toContain('Open in new tab')
  })

  it('tags the task row with Alt+Click only when the caller opts in', () => {
    taskLinkMocks.workbenchTaskItemLink.mockReturnValue({ kind: 'issue' })

    const withHint = buildHttpLinkActions(
      { primary: 'orca' },
      () => {},
      { worktreeId: 'wt-1', url: TASK_URL },
      undefined,
      { taskShortcutKeys: ['Alt', 'Click'] }
    )
    expect(withHint.secondaryActions?.[0]).toMatchObject({
      task: true,
      label: 'Open in Task',
      shortcutKeys: ['Alt', 'Click']
    })

    const withoutHint = buildHttpLinkActions({ primary: 'orca' }, () => {}, {
      worktreeId: 'wt-1',
      url: TASK_URL
    })
    expect(withoutHint.secondaryActions?.[0]?.task).toBe(true)
    expect(withoutHint.secondaryActions?.[0]?.shortcutKeys).toBeUndefined()
  })
})
