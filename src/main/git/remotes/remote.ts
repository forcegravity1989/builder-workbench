import {
  isUnmappedGitUpstreamError,
  normalizeGitErrorMessage,
  runPullWithDivergenceFallback
} from '../../../shared/git/remotes/git-remote-error'
import { isWorkbenchProduct } from '../../startup/workbench-product'
import {
  resolveConfiguredForkTracking,
  resolveProjectReviewPushTarget,
  resolveProjectReviewRemotes
} from '../../workbench/project-review-remotes'
import { resolveEffectiveGitUpstream } from '../../../shared/git/remotes/git-effective-upstream'
import { resolveConfiguredGitPushTarget } from '../../../shared/git/remotes/git-push-target-resolution'
import type { GitPushTarget } from '../../../shared/worktree/types'

import {
  type GitRuntimeOptions,
  gitOptionsForWorktree
} from '../command-runner/git-runtime-options'
import {
  postponeRepoRefMaintenance,
  withRepoRefMaintenancePaused
} from '../refs/maintenance/local-repo-ref-maintenance'
import { validateGitPushTarget } from './push-target-validation'
import { gitExecFileAsync } from '../command-runner/git-exec-file'
import { fetchForkRemoteWithStaleRefspecRepair } from '../refs/fork-remotes/fork-remote-stale-branch-refspec'
import { runWithGitReadCacheInvalidation } from '../source-control/git-read-cache-invalidation'
import { runWithGitWorktreeOperationLock } from '../../../shared/git/worktrees/git-worktree-operation-lock'
import { trackGitOperationWriters } from '../command-runner/git-writer-lifetime'

function explicitPushTarget(target: GitPushTarget): { remote: string; refspec: string } {
  return { remote: target.remoteName, refspec: `HEAD:${target.branchName}` }
}

async function hasConfiguredTracking(runGit: (args: string[]) => Promise<{ stdout: string }>) {
  const branch = (await runGit(['branch', '--show-current'])).stdout.trim()
  if (!branch) {
    return false
  }
  try {
    const { stdout } = await runGit(['config', '--get', `branch.${branch}.merge`])
    return Boolean(stdout.trim())
  } catch (error) {
    if (typeof error === 'object' && error && 'code' in error && error.code === 1) {
      return false
    }
    throw error
  }
}

export async function gitPush(
  worktreePath: string,
  _publish = false,
  pushTarget?: GitPushTarget,
  options: { forceWithLease?: boolean } & GitRuntimeOptions = {}
): Promise<void> {
  try {
    if (pushTarget) {
      await validateGitPushTarget(worktreePath, pushTarget, options)
    }
    // Honor configured fork push targets; use origin/HEAD only for first publication.
    const runGit = (args: string[]) =>
      gitExecFileAsync(args, gitOptionsForWorktree(worktreePath, options))
    const workflow =
      !pushTarget && isWorkbenchProduct() ? await resolveProjectReviewRemotes(runGit) : null
    const target = pushTarget
      ? explicitPushTarget(pushTarget)
      : workflow
        ? await resolveProjectReviewPushTarget(runGit, workflow.publish)
        : await resolveConfiguredGitPushTarget(runGit)
    const setUpstream = !workflow || !(await hasConfiguredTracking(runGit))
    const args = [
      'push',
      ...(options.forceWithLease ? ['--force-with-lease'] : []),
      ...(setUpstream ? ['--set-upstream'] : []),
      ...(target ? [target.remote, target.refspec] : ['origin', 'HEAD'])
    ]
    await gitExecFileAsync(args, gitOptionsForWorktree(worktreePath, options))
  } catch (error) {
    throw new Error(normalizeGitErrorMessage(error, 'push'))
  }
}

async function gitPullWithArgs(
  worktreePath: string,
  pullArgs: string[],
  pushTarget?: GitPushTarget,
  options: GitRuntimeOptions = {}
): Promise<void> {
  const runPull = async (effectiveArgs: string[]): Promise<void> => {
    if (pushTarget) {
      const target = await validateGitPushTarget(worktreePath, pushTarget, options)
      await gitExecFileAsync(
        ['pull', ...effectiveArgs, target.remoteName, target.branchName],
        gitOptionsForWorktree(worktreePath, options)
      )
      return
    }
    const git = (args: string[]) =>
      gitExecFileAsync(args, gitOptionsForWorktree(worktreePath, options))
    let unmappedError: unknown
    const upstream = await resolveEffectiveGitUpstream(git).catch((error) => {
      if (!isWorkbenchProduct() || !isUnmappedGitUpstreamError(error)) {
        throw error
      }
      unmappedError = error
      return null
    })
    if (upstream && !upstream.isConfiguredUpstream) {
      // Legacy worktrees may track origin/main; pull the effective branch shown by the UI.
      await gitExecFileAsync(
        ['pull', ...effectiveArgs, upstream.remoteName, upstream.branchName],
        gitOptionsForWorktree(worktreePath, options)
      )
      return
    }

    const forkTracking = unmappedError ? await resolveConfiguredForkTracking(git) : null
    if (unmappedError && !forkTracking) {
      throw unmappedError
    }
    await git([
      'pull',
      ...effectiveArgs,
      ...(forkTracking ? ['--', forkTracking.remoteName, forkTracking.branchName] : [])
    ])
  }

  try {
    await runPullWithDivergenceFallback(pullArgs, runPull)
  } catch (error) {
    throw new Error(normalizeGitErrorMessage(error, 'pull'))
  }
}

export async function gitPull(
  worktreePath: string,
  pushTarget?: GitPushTarget,
  options: GitRuntimeOptions = {}
): Promise<void> {
  // Respect the configured pull strategy and surface conflicts through the existing resolution flow.
  postponeRepoRefMaintenance()
  const lifetime = trackGitOperationWriters(options)
  await withRepoRefMaintenancePaused(
    'git-pull',
    () =>
      runWithGitWorktreeOperationLock(
        worktreePath,
        options.signal,
        () =>
          runWithGitReadCacheInvalidation(() =>
            gitPullWithArgs(worktreePath, [], pushTarget, lifetime.options)
          ),
        lifetime.waitForWriters
      ),
    lifetime.waitForWriters
  )
}

export async function gitFastForward(
  worktreePath: string,
  pushTarget?: GitPushTarget,
  options: GitRuntimeOptions = {}
): Promise<void> {
  postponeRepoRefMaintenance()
  const lifetime = trackGitOperationWriters(options)
  await withRepoRefMaintenancePaused(
    'git-fast-forward',
    () =>
      runWithGitWorktreeOperationLock(
        worktreePath,
        options.signal,
        () =>
          runWithGitReadCacheInvalidation(() =>
            gitPullWithArgs(worktreePath, ['--ff-only'], pushTarget, lifetime.options)
          ),
        lifetime.waitForWriters
      ),
    lifetime.waitForWriters
  )
}

export async function gitFetch(
  worktreePath: string,
  pushTarget?: GitPushTarget,
  options: GitRuntimeOptions = {}
): Promise<void> {
  // Pruning needs packed-refs.lock; wait for an idle pack's rewrite window rather than failing Fetch.
  postponeRepoRefMaintenance()
  const lifetime = trackGitOperationWriters(options)
  try {
    await withRepoRefMaintenancePaused(
      'git-fetch',
      async () => {
        if (pushTarget) {
          const target = await validateGitPushTarget(worktreePath, pushTarget, options)
          const runtimeOptions = gitOptionsForWorktree(worktreePath, lifetime.options)
          await fetchForkRemoteWithStaleRefspecRepair(
            (args, cwd) => gitExecFileAsync(args, { ...runtimeOptions, cwd }),
            worktreePath,
            target.remoteName,
            () =>
              gitExecFileAsync(['fetch', '--prune', target.remoteName], runtimeOptions).then(
                () => undefined
              )
          )
          return
        }
        await gitExecFileAsync(
          ['fetch', '--prune'],
          gitOptionsForWorktree(worktreePath, lifetime.options)
        )
      },
      lifetime.waitForWriters
    )
  } catch (error) {
    throw new Error(normalizeGitErrorMessage(error, 'fetch'))
  }
}
