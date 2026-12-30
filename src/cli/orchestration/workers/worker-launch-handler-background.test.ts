import { expect, test } from 'vitest'
import { isBackgroundRequested, stripBackgroundFlags } from './worker-launch-handler'

test('stripBackgroundFlags removes every boolean assignment form', () => {
  expect(
    stripBackgroundFlags([
      'orchestration',
      'worker-start',
      '--background',
      '--background=true',
      '--background=false',
      '--task',
      'task-1'
    ])
  ).toEqual(['orchestration', 'worker-start', '--task', 'task-1'])
})

test('stripBackgroundFlags preserves spec values and arguments after --', () => {
  expect(
    stripBackgroundFlags([
      'orchestration',
      'worker-start',
      '--spec',
      '--background=part-of-spec',
      '--background=true',
      '--',
      '--background=false'
    ])
  ).toEqual([
    'orchestration',
    'worker-start',
    '--spec',
    '--background=part-of-spec',
    '--',
    '--background=false'
  ])
})

test('background only activates for the parsed true boolean', () => {
  expect(isBackgroundRequested(true)).toBe(true)
  expect(isBackgroundRequested(false)).toBe(false)
  expect(isBackgroundRequested('false')).toBe(false)
  expect(isBackgroundRequested('0')).toBe(false)
})
