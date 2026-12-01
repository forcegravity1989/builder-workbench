import {
  findConfirmedRepoRegistration,
  RepoRegistrationSnapshotSchema,
  type RepoRegistrationSnapshot
} from '../../../shared/workbench/repo-removal'
import { type BrowserWindow, ipcMain } from 'electron'
import type { Store } from '../../persistence/loading-store/store'
import type { Project, ProjectUpdateArgs } from '../../../shared/project/project-types'
import {
  getRepoExecutionHostId,
  normalizeExecutionHostId,
  parseExecutionHostId
} from '../../../shared/execution-host/execution-host'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { enrichRepoGitUsernames } from '../../workspaces/catalog/repo-git-username-enrichment'
import { enrichMissingRepoGitRemoteIdentities } from '../../workspaces/catalog/repo-git-remote-identity-enrichment'
import { invalidateAuthorizedRootsCache } from '../worktrees/removal/registered-worktree-roots-cache'
import { notifyReposChanged } from './repos-changed-notification'
import { scheduleCurrentWorktreeBaseDirectoryWatcherSync } from '../worktrees/creation/worktree-base-directory-watcher'
import { notifyAutomationsChangedForRemoval } from './automations-changed-notification'
import { ProjectUpdateIpcArgs, parseProjectGroupIpcArgs } from './repo-ipc-arg-schemas'
import {
  visibleProjectHostSetups,
  visibleRepos
} from '../../persistence/migrating-orcad-catalog/source/catalog/orcad-source-visibility'
import {
  assertWslMoveProjectWritable,
  assertWslMoveReposWritable,
  isWslMoveSourceHost
} from '../../persistence/moving-wsl-projects/quiescence/wsl-move-scope-guard'
import { listWslMovedProjects } from '../../persistence/moving-wsl-projects/desktop-state/wsl-moved-projects'
import {
  forgetHostRepoCatalogRepo,
  listHostRepoCatalogSnapshots
} from '../../host-repo-catalog-snapshot/host-repo-catalog-snapshot-recorder'
import { listEnvironments } from '../../../shared/remote-runtime/host-store/runtime-environment-store'
import { getRuntimeEnvironmentRegistryRoot } from '../runtime-environments/catalog/runtime-environment-registry-root'
import { isGatedOffWslHost } from '../../wsl/host-lifecycle/wsl-host-gate'

export function registerRepoCatalogHandlers(
  mainWindow: BrowserWindow,
  store: Store,
  runtime: Pick<OrcaRuntimeService, 'removeProject'>
): void {
  // Enrichment deduplicates by callback identity; per-call closures accumulate broadcasts during slow sweeps.
  const broadcastReposChanged = (): void => notifyReposChanged(mainWindow)

  ipcMain.handle('repos:list', () => {
    enrichMissingRepoGitRemoteIdentities(store, { onChanged: broadcastReposChanged })
    // Git/gh username discovery must not block synchronous listing; completion triggers a refresh (#7225).
    enrichRepoGitUsernames(store, { onChanged: broadcastReposChanged })
    return visibleRepos(store)
  })

  // The local rows `repos:list` hides once their WSL host owns them; read-only, for their chats.
  ipcMain.handle('repos:listWslMoved', () =>
    listWslMovedProjects(store.getRepos(), store.getFolderWorkspaces())
  )

  // Desktop-only reads (environment registry and saved state): never wakes a stopped distro.
  ipcMain.handle('repos:listHostCatalogSnapshots', async () =>
    listHostRepoCatalogSnapshots(
      store,
      (await listEnvironments(getRuntimeEnvironmentRegistryRoot())).filter(
        (environment) => !isGatedOffWslHost(environment)
      )
    )
  )

  ipcMain.handle('projects:list', () => {
    enrichMissingRepoGitRemoteIdentities(store, { onChanged: broadcastReposChanged })
    return store.getProjects()
  })

  ipcMain.handle('projects:update', (_event, rawArgs: ProjectUpdateArgs): Project | null => {
    const args = parseProjectGroupIpcArgs(
      ProjectUpdateIpcArgs,
      rawArgs,
      'project_update_invalid_args'
    )
    const project = store.getProjects().find((entry) => entry.id === args.projectId)
    assertWslMoveReposWritable(store, project?.sourceRepoIds ?? [])
    return store.updateProject(args.projectId, args.updates)
  })

  ipcMain.handle('projectHostSetups:list', () => {
    enrichMissingRepoGitRemoteIdentities(store, { onChanged: broadcastReposChanged })
    return visibleProjectHostSetups(store)
  })

  ipcMain.handle(
    'repos:reorder',
    (_event, args: { orderedIds: string[] }): { status: 'applied' | 'rejected' } => {
      // Reject stale drag permutations so the renderer can resync after concurrent changes.
      const ids = Array.isArray(args?.orderedIds) ? args.orderedIds : []
      const applied = store.reorderRepos(ids)
      if (applied) {
        notifyReposChanged(mainWindow)
        return { status: 'applied' }
      }
      return { status: 'rejected' }
    }
  )

  ipcMain.handle(
    'repos:reorderForHost',
    (
      _event,
      args: { orderedIds: string[]; hostId: string }
    ): { status: 'applied' | 'rejected' } => {
      const hostId = normalizeExecutionHostId(args?.hostId)
      if (!hostId) {
        return { status: 'rejected' }
      }
      const ids = Array.isArray(args?.orderedIds) ? args.orderedIds : []
      const applied = store.reorderReposForHost(ids, hostId)
      if (applied) {
        notifyReposChanged(mainWindow)
        return { status: 'applied' }
      }
      return { status: 'rejected' }
    }
  )

  // Removal is host-scoped because repo IDs can collide.
  ipcMain.handle(
    'repos:removeForHost',
    async (
      _event,
      args: {
        repoId: string
        hostId: string
        expected?: RepoRegistrationSnapshot
        cascadeAutomations?: boolean
      }
    ) => {
      const hostId = normalizeExecutionHostId(args.hostId)
      if (!hostId) {
        throw new Error(`Invalid host ID: ${args.hostId}`)
      }
      if (isWslMoveSourceHost(hostId)) {
        assertWslMoveProjectWritable(store, { repoId: args.repoId })
      }
      const expected =
        args.expected === undefined
          ? undefined
          : RepoRegistrationSnapshotSchema.parse(args.expected)
      const repos = store.getRepos()
      const row = expected
        ? findConfirmedRepoRegistration(repos, {
            repoId: args.repoId,
            hostId,
            path: expected.path,
            addedAt: expected.addedAt
          })
        : repos.find((repo) => repo.id === args.repoId && getRepoExecutionHostId(repo) === hostId)
      if (expected && !row) {
        throw new Error('The project registration changed. Refresh and confirm removal again.')
      }
      const host = parseExecutionHostId(hostId)
      // Runtime sweeps stop local/SSH sessions absent from renderer listings; paired-server rows are residue.
      if (row && host?.kind !== 'runtime') {
        // Why: a human-confirmed removal cascades this host's abandoned automations through the
        // same controller removal, sharing one durable write. Automatic callers omit the opt-in (#754).
        await runtime.removeProject(row, expected, args.cascadeAutomations ?? false)
        scheduleCurrentWorktreeBaseDirectoryWatcherSync()
        return
      }
      store.removeProjectForHost({ id: args.repoId, executionHostId: hostId })
      if (host?.kind === 'runtime') {
        forgetHostRepoCatalogRepo(store, host.environmentId, args.repoId)
      }
      // Why: host-scoped removal abandons only this host's automations; a duplicate id on
      // another host keeps its own. The registration is already dropped in memory above, so
      // the cascade shares one durable write (kill-safe). Only a human-confirmed opt-in
      // cascades; automatic residue sweeps omit it (#754).
      if (
        args.cascadeAutomations &&
        store.cascadeDeleteAutomationsForRemovedRepo(args.repoId, hostId).length > 0
      ) {
        notifyAutomationsChangedForRemoval({ reason: 'definition' })
      }
      invalidateAuthorizedRootsCache()
      notifyReposChanged(mainWindow)
    }
  )
}
