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

// A remembered list source cannot override the project's remote. Detail and
// scoped entries have their own binding. CLI availability never decides routing.
export function isImplicitCodeHubTaskPage(input: {
  pageData: CodeHubTaskPageEntry
  selectedRepos: readonly Repo[]
}): boolean {
  const { pageData, selectedRepos } = input
  return (
    (!pageData.taskSource || ['github', 'codehub'].includes(pageData.taskSource)) &&
    !pageData.workbenchTaskScope &&
    !pageData.openGitHubWorkItem &&
    !pageData.openGitLabWorkItem &&
    !pageData.openLinearIssue &&
    !pageData.openJiraIssue &&
    selectedRepos.length > 0 &&
    selectedRepos.every((repo) => isCodeHubGitRemote(repo.gitRemoteIdentity))
  )
}

export function partitionTaskRepos(repos: Repo[]) {
  const codehubRepos: Repo[] = []
  const nativeRepos: Repo[] = []
  for (const repo of repos) {
    const group = isCodeHubGitRemote(repo.gitRemoteIdentity) ? codehubRepos : nativeRepos
    group.push(repo)
  }
  return { codehubRepos, nativeRepos }
}
