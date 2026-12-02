import type { GitUpstreamStatus } from '../../../../shared/git/status/git-status-types'
import type { GitPushTarget } from '../../../../shared/worktree/types'
import { upstreamOnlyCommitsArePatchEquivalent } from '../../../../shared/git/remotes/git-upstream-status'
import {
  isNoUpstreamError,
  isUnmappedGitUpstreamError,
  normalizeGitErrorMessage
} from '../../../../shared/git/remotes/git-remote-error'
import {
  getEffectiveGitUpstreamStatus,
  getGitUpstreamStatusForUpstreamName
} from '../../../../shared/git/remotes/git-effective-upstream'
import { hasCommitObjectViaGitExec } from '../../refs/resolution/commit-object-ref'
import { isWorkbenchProduct } from '../../../startup/workbench-product'
import {
  readProjectPublishedOid,
  resolveConfiguredForkTracking
} from '../../../workbench/project-review-remotes'
import type { GitCommandRunner } from '../../../../shared/git/remotes/git-effective-upstream'
import { getPublishTargetStatus } from '../../../../shared/git/remotes/git-publish-target-status'
import { gitExecFileAsync } from '../../command-runner/git-exec-file'
import { validateGitPushTarget } from '../../remotes/push-target-validation'
import { nativeAndWslGitUpstreamStatusReadOwner } from './git-upstream-status-read-owner'
import type { GitAdmissionTier } from '../../../../shared/rpc-contract/source-control/git-admission-tier-params'

type GitExecOptions = {
  wslDistro?: string
  admissionTier?: GitAdmissionTier
}

export function invalidateGitUpstreamStatusReads(): void {
  nativeAndWslGitUpstreamStatusReadOwner.invalidate()
}

function gitExecOptions(
  cwd: string,
  options: GitExecOptions = {}
): { cwd: string; wslDistro?: string; admissionTier?: GitAdmissionTier } {
  return {
    cwd,
    ...(options.wslDistro ? { wslDistro: options.wslDistro } : {}),
    ...(options.admissionTier ? { admissionTier: options.admissionTier } : {})
  }
}

async function getBehindCommitsArePatchEquivalent(
  worktreePath: string,
  upstreamName: string,
  options: GitExecOptions = {}
): Promise<boolean> {
  try {
    const { stdout } = await gitExecFileAsync(
      [
        'log',
        '--no-show-signature',
        '--no-color',
        '--format=%m',
        '--cherry-mark',
        '--right-only',
        `HEAD...${upstreamName}`,
        '--'
      ],
      gitExecOptions(worktreePath, options)
    )
    return upstreamOnlyCommitsArePatchEquivalent(stdout)
  } catch {
    // Failed patch-equivalence probes retain the conservative pull-first behavior.
    return false
  }
}

export async function readEffectivePublicationStatus(
  git: GitCommandRunner,
  getPatchEquivalence?: (upstreamName: string) => Promise<boolean>
): Promise<GitUpstreamStatus> {
  try {
    return await getEffectiveGitUpstreamStatus(git, getPatchEquivalence)
  } catch (error) {
    if (!isWorkbenchProduct() || !isUnmappedGitUpstreamError(error)) {
      throw error
    }
    const target = await resolveConfiguredForkTracking(git)
    if (!target) {
      throw error
    }
    const published = await readProjectPublishedOid(git, target.remoteName, target.branchName)
    if (!published) {
      return { hasUpstream: false, ahead: 0, behind: 0, hasConfiguredPushTarget: true }
    }
    if (!(await hasCommitObjectViaGitExec(git, published))) {
      return { hasUpstream: true, ahead: 0, behind: 0, comparisonNeedsFetch: true }
    }
    const { upstreamName: _oid, ...publication } = await getGitUpstreamStatusForUpstreamName(
      git,
      published
    )
    return publication
  }
}

async function readUpstreamStatus(
  worktreePath: string,
  pushTarget?: GitPushTarget,
  options: GitExecOptions = {}
): Promise<GitUpstreamStatus> {
  try {
    if (pushTarget) {
      const target = await validateGitPushTarget(worktreePath, pushTarget, options)
      return await getPublishTargetStatus(
        (args) => gitExecFileAsync(args, gitExecOptions(worktreePath, options)),
        target,
        (upstreamName) => getBehindCommitsArePatchEquivalent(worktreePath, upstreamName, options)
      )
    }
    const git = (args: string[]) => gitExecFileAsync(args, gitExecOptions(worktreePath, options))
    return await readEffectivePublicationStatus(git, (upstreamName) =>
      getBehindCommitsArePatchEquivalent(worktreePath, upstreamName, options)
    )
  } catch (error) {
    // Suppress only proven no-upstream errors; auth, corruption and unavailable repos must surface.
    if (isNoUpstreamError(error)) {
      return {
        hasUpstream: false,
        ahead: 0,
        behind: 0
      }
    }
    // Normalize before IPC so renderer errors omit subprocess preambles and local paths.
    throw new Error(normalizeGitErrorMessage(error, 'upstream'))
  }
}

export function getUpstreamStatus(
  worktreePath: string,
  pushTarget?: GitPushTarget,
  options: GitExecOptions = {}
): Promise<GitUpstreamStatus> {
  const executionIdentity = options.wslDistro
    ? ({ kind: 'wsl', distro: options.wslDistro } as const)
    : ({ kind: 'native' } as const)
  return nativeAndWslGitUpstreamStatusReadOwner.read(
    executionIdentity,
    worktreePath,
    pushTarget,
    () => readUpstreamStatus(worktreePath, pushTarget, options)
  )
}
