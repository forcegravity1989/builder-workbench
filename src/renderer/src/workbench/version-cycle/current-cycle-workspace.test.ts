import { beforeEach, expect, it, vi } from 'vitest'
import type { CycleScope } from './ports'
const mocks = vi.hoisted(() => ({
  state: {
    activeView: 'terminal',
    activeWorktreeId: 'wt',
    activeWorkspaceExecutionHostId: undefined as string | undefined,
    getKnownWorktreeById: () => ({ hostId: 'local' })
  }
}))
vi.mock('@/store', () => ({ useAppStore: { getState: () => mocks.state } }))
vi.mock('./native-cycle-workspace', () => ({
  cycleScopeForWorktree: (tree: { hostId: string }, workflow: string) => ({
    projectId: 'p',
    repoId: 'r',
    hostId: tree.hostId,
    workflow
  }),
  cycleScopeKey: (scope: CycleScope) =>
    JSON.stringify([scope.projectId, scope.repoId, scope.hostId, scope.workflow])
}))
import { assertCurrentCycleWorkspace } from './current-cycle-workspace'
const scope: CycleScope = { projectId: 'p', repoId: 'r', hostId: 'local', workflow: 'plan' }
beforeEach(() => {
  mocks.state.activeView = 'terminal'
  mocks.state.activeWorktreeId = 'wt'
  mocks.state.activeWorkspaceExecutionHostId = undefined
  mocks.state.getKnownWorktreeById = () => ({ hostId: 'local' })
})
// 环 4 ratchet 对冲（#1063）：两条薄用例合并为一条，断言原样保留。
it('accepts the fixed tree while active and rejects after a view, worktree, or host switch', () => {
  expect(() => assertCurrentCycleWorkspace(scope, 'wt')).not.toThrow()

  mocks.state.activeView = 'activity'
  expect(() => assertCurrentCycleWorkspace(scope, 'wt')).toThrow()
  mocks.state.activeView = 'terminal'
  mocks.state.activeWorktreeId = 'other'
  expect(() => assertCurrentCycleWorkspace(scope, 'wt')).toThrow()
  mocks.state.activeWorktreeId = 'wt'
  mocks.state.getKnownWorktreeById = () => ({ hostId: 'ssh:other' })
  expect(() => assertCurrentCycleWorkspace(scope, 'wt')).toThrow()
})
