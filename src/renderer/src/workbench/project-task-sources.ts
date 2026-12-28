import { getProjectHostSetupProjectionFromState } from '@/store/projects/project-host-setup-selector'
import type { AppState } from '@/store/types'
import type { Repo } from '../../../shared/repository/repo-types'
import { getRepoExecutionHostId } from '../../../shared/execution-host/execution-host'
import { normalizeRuntimePathForComparison } from '../../../shared/file-access/cross-platform-path'
import { projectRepositoryKey } from '../../../shared/workbench/team-project'
import { isWorkbenchShell } from './is-workbench-shell'

type Catalog = Pick<AppState, 'repos'> & Partial<Pick<AppState, 'projects' | 'projectHostSetups'>>
const sources = new WeakMap<object, readonly Repo[]>()
const parents = new WeakMap<Repo, Repo>()

export function taskSourceParent(repo: Repo | undefined) {
  return repo && parents.get(repo)
}

// A folder member is a task source, not an independent sidebar registration.
// Use the same catalog snapshot for the picker, provider queries and task actions.
export function taskSourceRepos(state: Catalog): readonly Repo[] {
  const { repos } = state
  if (!isWorkbenchShell() || !state.projects?.length || !state.projectHostSetups?.length) {
    return repos
  }
  const projection = getProjectHostSetupProjectionFromState(state)
  const cached = sources.get(projection)
  if (cached) {
    return cached
  }
  const local = repos.filter((repo) => getRepoExecutionHostId(repo) === 'local')
  const paths = new Set(local.map((repo) => normalizeRuntimePathForComparison(repo.path)))
  const remotes = new Set(local.map(projectRepositoryKey))
  const members: Repo[] = []
  for (const anchor of local) {
    if (anchor.kind !== 'folder') {
      continue
    }
    const setup = projection.setups.find(
      (row) => row.hostId === 'local' && row.repoId === anchor.id
    )
    const project = projection.projects.find((row) => row.id === setup?.projectId)
    for (const member of project?.members ?? []) {
      if (
        member.kind !== 'git' ||
        member.repoId ||
        !member.sourcePath ||
        (member.sourceHostId && member.sourceHostId !== 'local')
      ) {
        continue
      }
      const path = normalizeRuntimePathForComparison(member.sourcePath)
      const remote = projectRepositoryKey(member)
      if (!remote || paths.has(path) || remotes.has(remote)) {
        continue
      }
      const row: Repo = {
        id: `member:${anchor.id}:${member.id}`,
        path: member.sourcePath,
        kind: 'git',
        displayName: member.displayName,
        gitRemoteIdentity: member.gitRemoteIdentity,
        badgeColor: anchor.badgeColor,
        addedAt: anchor.addedAt
      }
      paths.add(path)
      remotes.add(remote)
      parents.set(row, anchor)
      members.push(row)
    }
  }
  const result = members.length ? [...repos, ...members] : repos
  sources.set(projection, result)
  return result
}
