import type { Repo } from '../../../shared/repository/repo-types'
import type { TaskPageData } from '@/store/slices/ui/ui-slice-contract-core'
import { getRepoExecutionHostId } from '../../../shared/execution-host/execution-host'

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
