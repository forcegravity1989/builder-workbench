import {
  normalizeGitErrorMessage,
  runPullWithDivergenceFallback
} from '../../../shared/git/remotes/git-remote-error'
import { isWorkbenchProduct } from '../../startup/workbench-product'
import {
  readProjectPublishedOid,
  resolveWorkbenchForkPushTarget
} from '../../workbench/project-review-remotes'
import {
  resolveEffectiveGitUpstream,
  getGitUpstreamStatusForUpstreamName
} from '../../../shared/git/remotes/git-effective-upstream'
import { shouldForcePushWithLeaseForUpstream } from '../../../shared/git/remotes/git-upstream-status'
import { getBehindCommitsArePatchEquivalent } from '../source-control/upstream/upstream'
import { branchFullRef } from '../../../shared/workbench/branch-ref'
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
      !pushTarget && isWorkbenchProduct() ? await resolveWorkbenchForkPushTarget(runGit) : null
    const target = pushTarget
      ? explicitPushTarget(pushTarget)
      : workflow
        ? explicitPushTarget(workflow)
        : await resolveConfiguredGitPushTarget(runGit)
    const setUpstream = !workflow || !(await hasConfiguredTracking(runGit))
    let force = options.forceWithLease ? '--force-with-lease' : null
    let verifiedRefspec: string | undefined
    if (force && workflow) {
      const [oid, local] = await Promise.all([
        readProjectPublishedOid(runGit, workflow.remoteName, workflow.branchName),
        runGit(['rev-parse', '--verify', 'HEAD'])
      ])
      const localOid = local.stdout.trim()
      const status = oid
        ? await getGitUpstreamStatusForUpstreamName(runGit, oid, (ref) =>
            getBehindCommitsArePatchEquivalent(runGit, ref)
          )
        : undefined
      if (
        !oid ||
        !shouldForcePushWithLeaseForUpstream(status) ||
        (await runGit(['rev-parse', '--verify', 'HEAD'])).stdout.trim() !== localOid
      ) {
        throw new Error('无法确认推送仓的提交可安全替换。请先核对 fork 上的分支。')
      }
      const remoteRef = branchFullRef(workflow.branchName)
      force = `--force-with-lease=${remoteRef}:${oid}`
      verifiedRefspec = `${localOid}:${remoteRef}`
    }
    const args = [
      'push',
      ...(force ? [force] : []),
      ...(setUpstream && !verifiedRefspec ? ['--set-upstream'] : []),
      ...(target ? [target.remote, verifiedRefspec ?? target.refspec] : ['origin', 'HEAD'])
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
    const fork = isWorkbenchProduct() ? await resolveWorkbenchForkPushTarget(git) : null
    if (fork) {
      await git(['pull', ...effectiveArgs, '--', fork.remoteName, fork.branchName])
      return
    }
    const upstream = await resolveEffectiveGitUpstream(git)
    if (upstream && !upstream.isConfiguredUpstream) {
      await git(['pull', ...effectiveArgs, '--', upstream.remoteName, upstream.branchName])
      return
    }
    await git(['pull', ...effectiveArgs])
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
