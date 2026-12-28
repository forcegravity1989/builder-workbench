import { expect, it } from 'vitest'
import {
  structuredSessionBackgroundTasksHoldWork,
  structuredSessionBackgroundTasksView
} from './structured-session-background-tasks-view'

it('does not offer provider Stop for an orchestration-only roster', () => {
  const view = structuredSessionBackgroundTasksView(
    {
      state: 'monitoring',
      workerDock: { revision: 'epoch:1', open: true },
      children: [],
      supportsStopAll: true
    },
    null
  )
  expect(view.offersStopAll).toBe(false)
})

it('retains untargeted Stop for unlisted provider work during a turn', () => {
  const view = structuredSessionBackgroundTasksView(
    {
      state: 'monitoring',
      incomplete: true,
      children: [],
      supportsStopAll: true
    },
    'turn-1'
  )
  expect(view.offersStopAll).toBe(true)
})

it('counts live child work as held work, but not a worker-dock marker alone', () => {
  const dockOnly = {
    state: 'monitoring' as const,
    workerDock: { revision: 'epoch:2', open: false },
    children: []
  }
  expect(structuredSessionBackgroundTasksHoldWork(dockOnly)).toBe(false)
  expect(
    structuredSessionBackgroundTasksHoldWork({
      ...dockOnly,
      children: [
        {
          id: 'child-1',
          kind: 'agent',
          state: 'working',
          membership: 'live',
          firstObservedAt: 1,
          observedAt: 1,
          stoppable: true,
          invocation: { invocationId: 'invocation-1', generation: 1 }
        }
      ]
    })
  ).toBe(true)
})

it('does not hold /clear or show provider strip when only workerDock presence is present without children', () => {
  const dockWithoutChildren = {
    state: 'monitoring' as const,
    workerDock: { revision: 'epoch:3', open: true }
  }
  const view = structuredSessionBackgroundTasksView(dockWithoutChildren, null)
  expect(view.show).toBe(false)
  expect(view.isMonitoring).toBe(false)
  expect(view.offersStopAll).toBe(false)
  expect(structuredSessionBackgroundTasksHoldWork(dockWithoutChildren)).toBe(false)
})

it('releases idle /clear monitoring for proven-blocked children while retaining protection and offering idle Stop all for unverifiable or unstoppable work', () => {
  const blockedOnly = structuredSessionBackgroundTasksView(
    {
      state: 'monitoring',
      supportsStopAll: false,
      children: [
        {
          id: 'child-blocked',
          kind: 'agent',
          state: 'blocked',
          membership: 'live',
          firstObservedAt: 1,
          observedAt: 2,
          stoppable: false,
          invocation: { invocationId: 'inv-blocked', generation: 1 }
        }
      ]
    },
    null
  )
  expect(blockedOnly.show).toBe(true)
  expect(blockedOnly.isMonitoring).toBe(false)
  expect(blockedOnly.offersStopAll).toBe(true)

  const unverifiableOrActive = structuredSessionBackgroundTasksView(
    {
      state: 'monitoring',
      supportsStopAll: false,
      children: [
        {
          id: 'child-lost',
          kind: 'command',
          state: 'unverifiable',
          membership: 'live',
          firstObservedAt: 1,
          observedAt: 2,
          stoppable: false,
          invocation: { invocationId: 'inv-lost', generation: 1 }
        },
        {
          id: 'child-working',
          kind: 'command',
          state: 'working',
          membership: 'live',
          firstObservedAt: 1,
          observedAt: 2,
          stoppable: false,
          invocation: { invocationId: 'inv-work', generation: 1 }
        }
      ]
    },
    null
  )
  expect(unverifiableOrActive.isMonitoring).toBe(true)
  expect(unverifiableOrActive.offersStopAll).toBe(true)
})
