import {
  getInitialTaskRepoSelection,
  getTaskEligibleRepos
} from '../../../shared/work-items/task-repo-selection'
import {
  projectExecutionRepos,
  projectRemoteKey,
  projectRepositoryKey
} from '../../../shared/workbench/team-project'
import type { Repo } from '../../../shared/repository/repo-types'
import type { TaskPageData } from '@/store/slices/ui/ui-slice-contract-core'
import { getRepoExecutionHostId } from '../../../shared/execution-host/execution-host'

// Keep separate origins (including forks) distinct. Within one remote, use
// the same default checkout Orca picks when opening Tasks.
export function projectTaskRepos(
  project: { repositories: readonly string[] },
  repos: readonly Repo[]
) {
  const eligible = getTaskEligibleRepos(projectExecutionRepos(project, repos))
  return project.repositories.flatMap((key) => {
    const candidates = eligible.filter(
      (repo) => projectRepositoryKey(repo) === projectRemoteKey(key)
    )
    const selected = getInitialTaskRepoSelection(candidates, undefined, undefined)
    const repo = candidates.find((candidate) => selected.has(candidate.id))
    return repo ? [repo] : []
  })
}

// openTaskPage keeps this exact object. Do not persist a one-time preselection
// as a default or impose a version scope on the ordinary Tasks page.
const selections = new WeakMap<TaskPageData, readonly string[]>()
export function projectTaskPage(
  repos: readonly Repo[],
  provider: 'github' | 'codehub'
): TaskPageData {
  const page: TaskPageData = { preselectedRepoId: repos[0]?.id, taskSource: provider }
  selections.set(
    page,
    repos.map((repo) => repo.id)
  )
  return page
}

export function sharedTaskSelection(page: TaskPageData, repos: readonly Repo[]) {
  const ids = page.workbenchTaskScope?.project?.repoIds ?? selections.get(page)
  if (!ids) {
    return null
  }
  return new Set(
    repos
      .filter((repo) => getRepoExecutionHostId(repo) === 'local' && ids.includes(repo.id))
      .map((repo) => repo.id)
  )
}
