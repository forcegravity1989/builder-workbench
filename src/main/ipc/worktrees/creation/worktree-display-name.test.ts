import { expect, it } from 'vitest'
import {
  resolveWorktreeCreateDisplayNameMeta,
  resolveWorktreeCreateDisplayNameRequest
} from './worktree-display-name'

it('pins hand-entered issue names even when they match the automatic branch seed', () => {
  const seed = 'issue-18'
  const fallback = { requestedName: seed, sanitizedName: seed }
  function metadata(input: string, kind: 'user' | 'generated', branch: string) {
    const request = resolveWorktreeCreateDisplayNameRequest(input, kind, seed, false)
    return resolveWorktreeCreateDisplayNameMeta(request.value, branch, request.kind, fallback)
  }

  expect(metadata(seed, 'generated', seed)).toEqual({})
  expect(metadata(seed, 'generated', 'builder/issue-18')).toEqual({ displayNameIsPinned: false })
  for (const branch of [seed, 'builder/issue-18']) {
    expect(metadata(seed, 'user', branch)).toEqual({
      displayName: seed,
      displayNameIsPinned: true
    })
  }
  expect(metadata('手填开工名称', 'user', seed)).toEqual({
    displayName: '手填开工名称',
    displayNameIsPinned: true
  })
})
