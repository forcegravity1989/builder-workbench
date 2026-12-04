import { beforeEach, describe, expect, it, vi } from 'vitest'

const {
  handlers,
  notifyReposChanged,
  notifyAutomationsChangedForRemoval,
  invalidateAuthorizedRootsCache,
  forgetHostRepoCatalogRepo,
  scheduleCurrentWorktreeBaseDirectoryWatcherSync
} = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, args: unknown) => unknown>(),
  notifyReposChanged: vi.fn(),
  notifyAutomationsChangedForRemoval: vi.fn(),
  invalidateAuthorizedRootsCache: vi.fn(),
  forgetHostRepoCatalogRepo: vi.fn(),
  scheduleCurrentWorktreeBaseDirectoryWatcherSync: vi.fn()
}))

vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, fn: (event: unknown, args: unknown) => unknown) => {
      handlers.set(channel, fn)
    }
  }
}))
vi.mock('./repos-changed-notification', () => ({ notifyReposChanged }))
vi.mock('./automations-changed-notification', () => ({ notifyAutomationsChangedForRemoval }))
vi.mock('../worktrees/removal/registered-worktree-roots-cache', () => ({
  invalidateAuthorizedRootsCache
}))
vi.mock('../worktrees/creation/worktree-base-directory-watcher', () => ({
  scheduleCurrentWorktreeBaseDirectoryWatcherSync
}))
vi.mock('../../host-repo-catalog-snapshot/host-repo-catalog-snapshot-recorder', () => ({
  forgetHostRepoCatalogRepo,
  listHostRepoCatalogSnapshots: vi.fn()
}))
vi.mock('../../workspaces/catalog/repo-git-username-enrichment', () => ({
  enrichRepoGitUsernames: vi.fn()
}))
vi.mock('../../workspaces/catalog/repo-git-remote-identity-enrichment', () => ({
  enrichMissingRepoGitRemoteIdentities: vi.fn()
}))
vi.mock('../../persistence/moving-wsl-projects/quiescence/wsl-move-scope-guard', () => ({
  assertWslMoveProjectWritable: vi.fn(),
  assertWslMoveReposWritable: vi.fn(),
  isWslMoveSourceHost: () => false
}))
vi.mock('../../persistence/migrating-orcad-catalog/source/catalog/orcad-source-visibility', () => ({
  visibleProjectHostSetups: vi.fn(() => []),
  visibleRepos: vi.fn(() => [])
}))
vi.mock('../../persistence/moving-wsl-projects/desktop-state/wsl-moved-projects', () => ({
  listWslMovedProjects: vi.fn(() => [])
}))
vi.mock('../../../shared/remote-runtime/host-store/runtime-environment-store', () => ({
  listEnvironments: vi.fn(async () => [])
}))
vi.mock('../runtime-environments/catalog/runtime-environment-registry-root', () => ({
  getRuntimeEnvironmentRegistryRoot: vi.fn(() => '')
}))
vi.mock('../../wsl/host-lifecycle/wsl-host-gate', () => ({ isGatedOffWslHost: () => false }))

import { registerRepoCatalogHandlers } from './repo-catalog-handlers'

function makeStore(cascadeResult: string[], repos: unknown[] = []) {
  return {
    getRepos: vi.fn(() => repos),
    getProjects: vi.fn(() => []),
    getFolderWorkspaces: vi.fn(() => []),
    removeProjectForHost: vi.fn(),
    cascadeDeleteAutomationsForRemovedRepo: vi.fn(() => cascadeResult)
  }
}

// #754 / F4: paired-server residue rows (absent locally, present on a runtime host) cascade
// in the desktop removal handler itself; local/SSH rows instead delegate to the controller
// (runtime-repository-settings-controller-cascade.test.ts). The residue path drops the
// registration in memory BEFORE the cascade's single durable write (F2 kill-safe ordering)
// and cascades only on the human opt-in — automatic callers omit the flag.
describe('repo-catalog removal automation cascade', () => {
  beforeEach(() => {
    handlers.clear()
    notifyReposChanged.mockClear()
    notifyAutomationsChangedForRemoval.mockClear()
    invalidateAuthorizedRootsCache.mockClear()
    forgetHostRepoCatalogRepo.mockClear()
    scheduleCurrentWorktreeBaseDirectoryWatcherSync.mockClear()
  })

  function register(store: ReturnType<typeof makeStore>, removeProject = vi.fn()) {
    registerRepoCatalogHandlers({} as never, store as never, { removeProject } as never)
    return removeProject
  }

  it('cascades paired-server residue only on the opt-in, after the registration drop', async () => {
    const optedIn = makeStore(['auto-1'], [])
    register(optedIn)
    await handlers.get('repos:removeForHost')!(null, {
      repoId: 'dup',
      hostId: 'runtime:env-1',
      cascadeAutomations: true
    })
    expect(optedIn.removeProjectForHost).toHaveBeenCalledWith({
      id: 'dup',
      executionHostId: 'runtime:env-1'
    })
    expect(forgetHostRepoCatalogRepo).toHaveBeenCalledWith(optedIn, 'env-1', 'dup')
    expect(optedIn.cascadeDeleteAutomationsForRemovedRepo).toHaveBeenCalledWith(
      'dup',
      'runtime:env-1'
    )
    expect(notifyAutomationsChangedForRemoval).toHaveBeenCalledWith({ reason: 'definition' })
    expect(optedIn.removeProjectForHost.mock.invocationCallOrder[0]).toBeLessThan(
      optedIn.cascadeDeleteAutomationsForRemovedRepo.mock.invocationCallOrder[0]
    )

    const automatic = makeStore(['auto-1'], [])
    register(automatic)
    notifyAutomationsChangedForRemoval.mockClear()
    await handlers.get('repos:removeForHost')!(null, {
      repoId: 'dup',
      hostId: 'runtime:env-1'
    })
    expect(automatic.removeProjectForHost).toHaveBeenCalled()
    expect(automatic.cascadeDeleteAutomationsForRemovedRepo).not.toHaveBeenCalled()
    expect(notifyAutomationsChangedForRemoval).not.toHaveBeenCalled()

    const empty = makeStore([], [])
    register(empty)
    notifyAutomationsChangedForRemoval.mockClear()
    await handlers.get('repos:removeForHost')!(null, {
      repoId: 'dup',
      hostId: 'runtime:env-1',
      cascadeAutomations: true
    })
    expect(empty.cascadeDeleteAutomationsForRemovedRepo).toHaveBeenCalledWith(
      'dup',
      'runtime:env-1'
    )
    expect(notifyAutomationsChangedForRemoval).not.toHaveBeenCalled()
  })
})
