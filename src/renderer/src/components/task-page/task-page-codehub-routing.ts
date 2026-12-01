import { isCodeHubGitRemote } from '../../../../shared/codehub'
import type { Repo } from '../../../../shared/repository/repo-types'

/** Page-data entries that already name what to open; any of them decides the page on its own. */
export type CodeHubTaskPageEntry = {
  taskSource?: string | null
  workbenchTaskScope?: unknown
  openGitHubWorkItem?: unknown
  openGitLabWorkItem?: unknown
  openLinearIssue?: unknown
  openJiraIssue?: unknown
}

/**
 * Implicit CodeHub entry: no other entry named the page, and every selected repo is CodeHub.
 *
 * Why no CLI preflight (#876): task data is always read by the desktop CLI/account (#641), while
 * the preflight status follows the focused workspace's host. For a team project on a remote
 * runtime that status describes the teammate's machine, so gating on it sent the page into the
 * GitHub channel, where every CodeHub repo failed with "GitHub repository identity is unavailable".
 * A missing local CLI now surfaces as the CodeHub page's own error instead of a wrong provider.
 */
export function isImplicitCodeHubTaskPage(input: {
  pageData: CodeHubTaskPageEntry
  selectedRepos: readonly Repo[]
}): boolean {
  const { pageData, selectedRepos } = input
  return (
    !pageData.taskSource &&
    !pageData.workbenchTaskScope &&
    !pageData.openGitHubWorkItem &&
    !pageData.openGitLabWorkItem &&
    !pageData.openLinearIssue &&
    !pageData.openJiraIssue &&
    selectedRepos.length > 0 &&
    selectedRepos.every((repo) => isCodeHubGitRemote(repo.gitRemoteIdentity))
  )
}
