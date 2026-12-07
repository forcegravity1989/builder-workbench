import type { GitUpstreamStatus } from '../../../../shared/git/status/git-status-types'
import type { GitPushTarget } from '../../../../shared/worktree/types'
import {
  type DivergedUpstreamProbe,
  parseDivergedUpstreamProbe
} from '../../../../shared/git/remotes/git-upstream-status'
import {
  isNoUpstreamError,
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
  resolveWorkbenchForkPushTarget
} from '../../../workbench/project-review-remotes'
import type { GitCommandRunner } from '../../../../shared/git/remotes/git-effective-upstream'
import {
  getPublishTargetDisplayName,
  getPublishTargetStatus
} from '../../../../shared/git/remotes/git-publish-target-status'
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

export async function probeDivergedUpstream(
  git: GitCommandRunner,
  upstreamName: string
): Promise<DivergedUpstreamProbe> {
  try {
    const { stdout } = await git([
      'log',
      '--no-show-signature',
      '--no-color',
      // Topo order lists the upstream tip first, giving its OID without another process.
      '--format=%m %H',
      '--topo-order',
      '--cherry-mark',
      '--right-only',
      `HEAD...${upstreamName}`,
      '--'
    ])
    return parseDivergedUpstreamProbe(stdout)
  } catch {
    // Failed patch-equivalence probes retain the conservative pull-first behavior.
    return { behindCommitsArePatchEquivalent: false }
  }
}

export async function readEffectivePublicationStatus(
  git: GitCommandRunner,
  getPatchEquivalence?: (upstreamName: string) => Promise<DivergedUpstreamProbe>
): Promise<GitUpstreamStatus> {
  const target = isWorkbenchProduct() ? await resolveWorkbenchForkPushTarget(git) : null
  if (!target) {
    return getEffectiveGitUpstreamStatus(git, getPatchEquivalence)
  }
  return readForkPublicationStatus(git, target, getPatchEquivalence)
}

async function readForkPublicationStatus(
  git: GitCommandRunner,
  target: GitPushTarget,
  getPatchEquivalence?: (upstreamName: string) => Promise<DivergedUpstreamProbe>
): Promise<GitUpstreamStatus> {
  const tracked = await getPublishTargetStatus(git, target, getPatchEquivalence)
  if (tracked.hasUpstream) {
    return tracked
  }
  const upstreamName = getPublishTargetDisplayName(target)
  const published = await readProjectPublishedOid(git, target.remoteName, target.branchName)
  if (!published) {
    return { ...tracked, upstreamName }
  }
  if (!(await hasCommitObjectViaGitExec(git, published))) {
    return { hasUpstream: true, upstreamName, ahead: 0, behind: 0, comparisonNeedsFetch: true }
  }
  const publication = await getGitUpstreamStatusForUpstreamName(git, published, getPatchEquivalence)
  return { ...publication, upstreamName }
}

async function readUpstreamStatus(
  worktreePath: string,
  pushTarget?: GitPushTarget,
  options: GitExecOptions = {}
): Promise<GitUpstreamStatus> {
  try {
    const git = (args: string[]) => gitExecFileAsync(args, gitExecOptions(worktreePath, options))
    if (pushTarget) {
      const target = await validateGitPushTarget(worktreePath, pushTarget, options)
      const readStatus = isWorkbenchProduct() ? readForkPublicationStatus : getPublishTargetStatus
      return await readStatus(git, target, (upstreamName) =>
        probeDivergedUpstream(git, upstreamName)
      )
    }
    return await readEffectivePublicationStatus(git, (upstreamName) =>
      probeDivergedUpstream(git, upstreamName)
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
