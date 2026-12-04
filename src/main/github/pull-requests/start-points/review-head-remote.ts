import type { GitHubRepositoryIdentity } from '../../../../shared/github/repositories/repository-identity'
import { githubRepoIdentityKey } from '../../../../shared/github/repositories/repository-identity-key'
import type { IssueSourcePreference } from '../../../../shared/repository/repo-types'
import type { GhAccountBinding } from '../../../../shared/github/accounts/account-binding'
import { pickPreferredGitRemote } from '../../../../shared/git/remotes/preferred-git-remote'
import { getDefaultRemote } from '../../../git/remotes/repo-remote-queries'
import { getGitHubApiRepositoryForRemote } from '../../repositories/github-api-repository-remote-probe'

type GitExec = (args: string[]) => Promise<{ stdout: string; stderr: string }>

// Explicit origin matches issue listing; otherwise honor the upstream project's PR namespace.
export async function resolveGitHubReviewHeadRemote(args: {
  repoPath: string
  repository?: GitHubRepositoryIdentity
  issueSourcePreference?: IssueSourcePreference
  connectionId?: string | null
  localGitOptions?: { wslDistro?: string; ghAccount?: GhAccountBinding }
  gitExec: GitExec
}): Promise<string> {
  const { stdout } = await args.gitExec(['remote'])
  const remotes = stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
  if (args.repository) {
    const expected = githubRepoIdentityKey(args.repository)
    for (const remote of remotes) {
      const repository = await getGitHubApiRepositoryForRemote(
        args.repoPath,
        remote,
        args.connectionId,
        args.localGitOptions
      )
      if (repository && githubRepoIdentityKey(repository) === expected) {
        return remote
      }
    }
    throw new Error('No configured remote matches the linked pull request repository.')
  }
  if (args.issueSourcePreference === 'origin') {
    if (remotes.includes('origin')) {
      return 'origin'
    }
    throw new Error('Repo has no configured origin remote.')
  }
  // Avoid per-remote identity/auth probes unless multiple remotes make selection ambiguous.
  if (remotes.length > 1) {
    for (const remote of ['upstream', 'origin']) {
      if (!remotes.includes(remote)) {
        continue
      }
      const repository = await getGitHubApiRepositoryForRemote(
        args.repoPath,
        remote,
        args.connectionId ?? null,
        args.localGitOptions ?? {}
      )
      if (repository) {
        return remote
      }
    }
  }
  // Without GitHub identity, retain transport-specific remote selection.
  if (args.connectionId) {
    return pickPreferredGitRemote(remotes)
  }
  return getDefaultRemote(args.repoPath, args.localGitOptions ?? {}, remotes)
}
