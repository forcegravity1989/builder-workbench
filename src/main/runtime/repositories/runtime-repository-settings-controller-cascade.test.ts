/**
 * Human-confirmed project removal cascades this authority's automations in the same
 * durable write as the registration drop (kill-safe ordering), scoped to the removed
 * host. Only the explicit opt-in cascades; automatic callers (purge/rollback) omit it
 * and never delete automations (#754). The affected-set and host-isolation algorithm
 * is guarded by automation-removal-cascade.test.ts.
 */
import { describe, expect, it, vi } from 'vitest'
import type { Repo } from '../../../shared/repository/repo-types'

// Keep the test focused on the cascade decision: the WSL/worktree-preparation fences are
// guarded by their own suites and would otherwise drag Git/WSL state into a unit test.
vi.mock('../../persistence/moving-wsl-projects/quiescence/wsl-move-scope-guard', () => ({
  assertWslMoveRepoWritable: vi.fn()
}))
vi.mock('../../workspaces/creation/worktree-create-in-flight', () => ({
  assertNoProjectWorktreeCreate: vi.fn()
}))
vi.mock(
  '../../workspaces/creation/preparation/worktree-create-preparation-project-removal',
  () => ({
    releaseWorktreeCreatePreparationsForRepo: vi.fn()
  })
)
vi.mock('../../ipc/worktrees/removal/registered-worktree-roots-cache', () => ({
  invalidateAuthorizedRootsCache: vi.fn()
}))

import { RuntimeRepositorySettingsController } from './runtime-repository-settings-controller'

// A duplicate id spans two hosts; removing the remote row must scope the cascade to it.
function makeRepos(): Repo[] {
  return [
    {
      id: 'dup',
      path: '/laptop/dup',
      displayName: 'Dup Local',
      addedAt: 1,
      executionHostId: 'local'
    } as Repo,
    {
      id: 'dup',
      path: '/remote/dup',
      displayName: 'Dup Remote',
      addedAt: 2,
      connectionId: 'ssh-1'
    } as Repo
  ]
}

function createController(cascadeResult: string[] = ['auto-1']) {
  const repos = makeRepos()
  const removeProjectForHost = vi.fn()
  const cascadeDeleteAutomationsForRemovedRepo = vi.fn(() => cascadeResult)
  const notifyAutomationsChanged = vi.fn()
  const store = {
    getRepos: () => [...repos],
    removeProjectForHost,
    cascadeDeleteAutomationsForRemovedRepo
  }
  const controller = new RuntimeRepositorySettingsController({
    getStore: () => store as never,
    resolveRepo: async () => {
      throw new Error('resolveRepo unused: these tests pass Repo targets directly')
    },
    forgetTerminalTopology: vi.fn(),
    invalidateResolvedWorktrees: vi.fn(),
    invalidateWorktreeScan: vi.fn(),
    notifyReposChanged: vi.fn(),
    notifyAutomationsChanged,
    notifyWorktreesChanged: vi.fn()
  })
  return {
    controller,
    repos,
    removeProjectForHost,
    cascadeDeleteAutomationsForRemovedRepo,
    notifyAutomationsChanged
  }
}

describe('project removal automation cascade', () => {
  it('drops the registration first, then cascades and notifies only on the human opt-in', async () => {
    const optedIn = createController()
    await optedIn.controller.remove(optedIn.repos[1], undefined, true)
    expect(optedIn.removeProjectForHost).toHaveBeenCalledWith(optedIn.repos[1])
    expect(optedIn.cascadeDeleteAutomationsForRemovedRepo).toHaveBeenCalledWith('dup', 'ssh:ssh-1')
    expect(optedIn.notifyAutomationsChanged).toHaveBeenCalledTimes(1)
    expect(optedIn.removeProjectForHost.mock.invocationCallOrder[0]).toBeLessThan(
      optedIn.cascadeDeleteAutomationsForRemovedRepo.mock.invocationCallOrder[0]
    )

    const automatic = createController()
    await automatic.controller.remove(automatic.repos[1])
    expect(automatic.removeProjectForHost).toHaveBeenCalledWith(automatic.repos[1])
    expect(automatic.cascadeDeleteAutomationsForRemovedRepo).not.toHaveBeenCalled()
    expect(automatic.notifyAutomationsChanged).not.toHaveBeenCalled()
  })
})
