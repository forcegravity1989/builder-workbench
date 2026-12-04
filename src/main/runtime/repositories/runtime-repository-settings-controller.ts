import { isFolderRepo } from '../../../shared/repository/repo-kind'
import { isRepoHidden } from '../../../shared/project/catalog/hidden-projects'
import { commitProvenRepoKindChange } from '../../workspaces/catalog/folder-repo-git-conversion'
import type { Repo } from '../../../shared/repository/repo-types'
import {
  getRepoExecutionHostId,
  type ExecutionHostId
} from '../../../shared/execution-host/execution-host'
import type { SetupAgentStartupPolicy } from '../../../shared/workspace-setup/orca-yaml-hook-types'
import { buildSetupAgentStartupHookSettings } from '../../../shared/workspace-setup/repo-hook-settings-defaults'
import type { RuntimeRepoSelector } from '../workspaces/catalog/runtime-repo-selector'
import type { GhAccountBinding } from '../../../shared/github/accounts/account-binding'
import { invalidateAuthorizedRootsCache } from '../../ipc/worktrees/removal/registered-worktree-roots-cache'
import { prepareLocalWorktreeRootForRepo } from '../../workspaces/creation/worktree-root-preparation'
import type { RuntimeStore } from '../construction/runtime-store-contract'
import { assertWslMoveRepoWritable } from '../../persistence/moving-wsl-projects/quiescence/wsl-move-scope-guard'
import { teardownStops } from '../workspaces/removal/owned-session-teardown-policy'
import { assertNoProjectWorktreeCreate } from '../../workspaces/creation/worktree-create-in-flight'
import { releaseWorktreeCreatePreparationsForRepo } from '../../workspaces/creation/preparation/worktree-create-preparation-project-removal'
import {
  findConfirmedRepoRegistration,
  type RepoRegistrationSnapshot
} from '../../../shared/workbench/repo-removal'

const PROJECT_TERMINAL_STOP_BUDGET_MS = 10_000

type RuntimeRepositorySettingsDependencies = {
  getStore: () => RuntimeStore | null
  resolveRepo: (selector: RuntimeRepoSelector) => Promise<Repo>
  forgetTerminalTopology: (repoId: string) => void
  /** Optional so test doubles and older wiring keep removing without it. */
  stopProjectTerminals?: (
    repo: Repo,
    options: { deadline: number; closeStructuredSessions: boolean }
  ) => Promise<unknown>
  invalidateResolvedWorktrees: () => void
  invalidateWorktreeScan: (repoId: string) => void
  notifyReposChanged: () => void
  notifyAutomationsChanged: () => void
  notifyWorktreesChanged: (repoId: string, options: { invalidateGitScans: false }) => void
}

type RepositoryUpdates = Partial<
  Pick<
    Repo,
    | 'displayName'
    | 'badgeColor'
    | 'projectVisibility'
    | 'repoIcon'
    | 'upstream'
    | 'hookSettings'
    | 'editorFormatter'
    | 'worktreeBaseRef'
    | 'worktreeBasePath'
    | 'kind'
    | 'symlinkPaths'
    | 'dictationTerms'
    | 'issueSourcePreference'
    | 'defaultJiraProject'
    | 'externalWorktreeVisibility'
    | 'externalWorktreeVisibilityPromptDismissedAt'
    | 'externalWorktreeInboxBaselinePaths'
    | 'importedExternalWorktreePaths'
    | 'agentWorktreeVisibility'
    | 'customWorktreeVisibilitySources'
    | 'worktreeVisibilitySourcePreferences'
    | 'projectGroupId'
  >
> & {
  projectGroupOrder?: number | null
  sourceControlAi?: Repo['sourceControlAi'] | null
  workspaceCleanupPolicy?: Repo['workspaceCleanupPolicy'] | null
  externalWorktreeDiscoverySuppressedAt?: Repo['externalWorktreeDiscoverySuppressedAt'] | null
  hiddenAt?: Repo['hiddenAt'] | null
  /** Only `null` clears; `omitUndefined` drops a stripped (undefined) field so it never unbinds. */
  ghAccount?: GhAccountBinding | null
  browserProfileId?: string | null
  /** Changes this one hook setting, keeping the rest of the saved row's. */
  setupAgentStartupPolicy?: SetupAgentStartupPolicy
}

// Main computes each row's `visible` from these over cached raw Git scans, so re-list without rescanning.
const WORKTREE_VISIBILITY_INPUTS = [
  'externalWorktreeVisibility',
  'importedExternalWorktreePaths',
  'agentWorktreeVisibility',
  'worktreeBasePath',
  'customWorktreeVisibilitySources',
  'worktreeVisibilitySourcePreferences'
] as const satisfies readonly (keyof RepositoryUpdates)[]

function omitUndefined<T extends Record<string, unknown>>(value: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(value).filter(([, entry]) => entry !== undefined)
  ) as Partial<T>
}

export class RuntimeRepositorySettingsController {
  constructor(private readonly deps: RuntimeRepositorySettingsDependencies) {}

  async show(repoSelector: RuntimeRepoSelector): Promise<Repo> {
    return await this.deps.resolveRepo(repoSelector)
  }

  async setBaseRef(repoSelector: string, baseRef: string): Promise<Repo> {
    const store = this.requireStore()
    const repo = await this.deps.resolveRepo(repoSelector)
    assertWslMoveRepoWritable(store, repo)
    if (isFolderRepo(repo)) {
      throw new Error('Folder mode does not support base refs.')
    }
    const updated = store.updateRepo(repo, { worktreeBaseRef: baseRef })
    if (!updated) {
      throw new Error('repo_not_found')
    }
    this.deps.invalidateResolvedWorktrees()
    this.deps.notifyReposChanged()
    return updated
  }

  /** View-only: hiding stops nothing, so terminals, agents and automations keep running. */
  async setHidden(repoSelector: RuntimeRepoSelector, hidden: boolean): Promise<Repo> {
    const store = this.requireStore()
    const repo = await this.deps.resolveRepo(repoSelector)
    if (isRepoHidden(repo) === hidden) {
      return repo
    }
    assertWslMoveRepoWritable(store, repo)
    const updated = store.updateRepo(repo, { hiddenAt: hidden ? Date.now() : null })
    if (!updated) {
      throw new Error('repo_not_found')
    }
    this.deps.notifyReposChanged()
    return updated
  }

  async update(repoSelector: string, updates: RepositoryUpdates): Promise<Repo> {
    const store = this.requireStore()
    const repo = await this.deps.resolveRepo(repoSelector)
    assertWslMoveRepoWritable(store, repo)
    const { setupAgentStartupPolicy, ...rowUpdates } = updates
    const sanitizedUpdates = omitUndefined(rowUpdates)
    if ('worktreeBasePath' in updates && updates.worktreeBasePath === undefined) {
      sanitizedUpdates.worktreeBasePath = undefined
    }
    if (
      'externalWorktreeDiscoverySuppressedAt' in updates &&
      updates.externalWorktreeDiscoverySuppressedAt === null
    ) {
      sanitizedUpdates.externalWorktreeDiscoverySuppressedAt = undefined
    }
    if ('hiddenAt' in updates && updates.hiddenAt === null) {
      sanitizedUpdates.hiddenAt = undefined
    }
    if ('sourceControlAi' in updates && updates.sourceControlAi === null) {
      sanitizedUpdates.sourceControlAi = null
    }
    const write = (proven: Pick<Repo, 'folderUpgradeGitRootPath'>): Repo | null => {
      assertWslMoveRepoWritable(store, repo)
      // Why read here: the caller's copy of the row may predate a script another device just saved.
      const saved = store.getRepoForHost?.(repo.id, getRepoExecutionHostId(repo)) ?? repo
      const hookSettings = setupAgentStartupPolicy
        ? {
            hookSettings: buildSetupAgentStartupHookSettings(
              sanitizedUpdates.hookSettings ?? saved.hookSettings,
              setupAgentStartupPolicy
            )
          }
        : {}
      return store.updateRepo(repo, { ...sanitizedUpdates, ...hookSettings, ...proven })
    }
    const updated =
      sanitizedUpdates.kind === 'git' && isFolderRepo(repo)
        ? await commitProvenRepoKindChange(store, repo, write, true)
        : write({})
    if (!updated) {
      throw new Error('repo_not_found')
    }
    if ('worktreeBasePath' in updates) {
      await prepareLocalWorktreeRootForRepo(store, updated)
      invalidateAuthorizedRootsCache()
    }
    this.deps.invalidateResolvedWorktrees()
    if ('worktreeBasePath' in updates) {
      this.deps.invalidateWorktreeScan(repo.id)
    }
    this.deps.notifyReposChanged()
    if (WORKTREE_VISIBILITY_INPUTS.some((key) => key in updates)) {
      this.deps.notifyWorktreesChanged(repo.id, { invalidateGitScans: false })
    }
    return updated
  }

  /** `repo.rm` names a selector; this desktop's own removal names the exact host row. */
  async remove(
    target: string | Repo,
    expected?: RepoRegistrationSnapshot,
    cascadeAutomations = false
  ): Promise<{ removed: true }> {
    const store = this.deps.getStore()
    if (!store?.removeProjectForHost) {
      throw new Error('runtime_unavailable')
    }
    const repo = typeof target === 'string' ? await this.deps.resolveRepo(target) : target
    const assertRegistration = (): void => {
      if (
        expected &&
        !findConfirmedRepoRegistration(store.getRepos(), {
          repoId: repo.id,
          hostId: getRepoExecutionHostId(repo),
          path: expected.path,
          addedAt: expected.addedAt
        })
      ) {
        throw new Error('The project registration changed. Refresh and confirm removal again.')
      }
    }
    assertRegistration()
    assertWslMoveRepoWritable(store, repo)
    assertNoProjectWorktreeCreate(repo)
    // Host owns all shells; clients may stop only loaded workspaces or none. Bound teardown inside repo.rm timeout.
    const deadline = Date.now() + PROJECT_TERMINAL_STOP_BUDGET_MS
    const stopProjectTerminals = async (closeStructuredSessions: boolean): Promise<void> => {
      await this.deps
        .stopProjectTerminals?.(repo, { deadline, closeStructuredSessions })
        .catch((error: unknown) => {
          console.warn('[runtime] failed to stop project terminals on removal', error)
        })
    }
    await stopProjectTerminals(false)
    assertRegistration()
    // Recheck both fences after stop awaits.
    assertWslMoveRepoWritable(store, repo)
    assertNoProjectWorktreeCreate(repo)
    releaseWorktreeCreatePreparationsForRepo(store, repo)
    store.removeProjectForHost(repo)
    // Why: cascade synchronously after the in-memory registration drop, before the next await,
    // so the single durable flush captures both the removal and the abandoned automations (#754).
    this.cascadeAutomations(store, repo.id, getRepoExecutionHostId(repo), cascadeAutomations)
    // Sweep again for terminals spawned during stop. Retire chats only after the final WSL fence because that step is irreversible.
    await stopProjectTerminals(teardownStops('project-removal', 'structured-chat'))
    this.deps.forgetTerminalTopology(repo.id)
    this.deps.invalidateResolvedWorktrees()
    this.deps.invalidateWorktreeScan(repo.id)
    invalidateAuthorizedRootsCache()
    this.deps.notifyReposChanged()
    return { removed: true }
  }

  reorder(orderedIds: string[]): { status: 'applied' | 'rejected' } {
    const store = this.deps.getStore()
    if (!store?.reorderRepos) {
      throw new Error('runtime_unavailable')
    }
    if (!store.reorderRepos(orderedIds)) {
      return { status: 'rejected' }
    }
    this.deps.invalidateResolvedWorktrees()
    this.deps.notifyReposChanged()
    return { status: 'applied' }
  }

  // Why: removal abandons this authority's automations for the project. The registration is
  // dropped in memory first so the cascade shares one durable write — a kill between the two
  // must not leave automations gone with the project still registered. Scoped to the removed
  // host so a duplicate id on another host keeps its own; the affected set is stable after
  // removal (stored-target attribution). Only a human-confirmed opt-in cascades; automatic
  // purge/rollback callers omit it. Each authority cascades only its own store (#754).
  private cascadeAutomations(
    store: RuntimeStore,
    repoId: string,
    hostId: ExecutionHostId | undefined,
    enabled: boolean
  ): void {
    if (enabled && store.cascadeDeleteAutomationsForRemovedRepo?.(repoId, hostId).length) {
      this.deps.notifyAutomationsChanged()
    }
  }

  private requireStore(): RuntimeStore {
    const store = this.deps.getStore()
    if (!store) {
      throw new Error('runtime_unavailable')
    }
    return store
  }
}
