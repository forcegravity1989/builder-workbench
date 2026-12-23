import { useAppStore } from '@/store'
import { getProjectHostSetupProjectionFromState } from '@/store/projects/project-host-setup-selector'
import { getRepoExecutionHostId } from '../../../shared/execution-host/execution-host'
import { projectMaterialRepoId } from '../../../shared/workbench/project-material'
import { nativeProjectManifest } from '../../../shared/workbench/team-project'
import { openWorkbenchGlobalPage } from './project-page-state'
import { useProjectPage, type ManagedDestination } from './project-page-location'
import { currentProjectRepo, resolveProjectSource } from './project-source-resolution'
import {
  useSharedProjectVersions,
  projectRegistrations,
  projectExecutionRepos,
  sharedProjectVersions
} from './shared-project-versions'

export function openManagedProject(
  id: string,
  view: ManagedDestination['view'] = 'overview',
  version?: string,
  goalId?: string
) {
  const anchorId = id.startsWith('local:')
    ? id.slice(6)
    : (sharedProjectVersions(id)?.anchorId ?? projectRegistrations().byId.get(id))
  openWorkbenchGlobalPage({
    kind: 'project-overview',
    options: anchorId ? { hostId: 'local', repoId: anchorId } : null,
    managed: { id, view, version, goalId }
  })
}

export function useManagedDestination(): ManagedDestination | null {
  const page = useProjectPage()
  const repos = useAppStore((s) => s.repos)
  const { projects, setups } = useAppStore(getProjectHostSetupProjectionFromState)
  const versions = useSharedProjectVersions()
  const selected = useAppStore((s) => {
    if (page?.kind === 'project-overview') {
      return page.options?.hostId === 'local'
        ? s.repos.find(
            (r) => r.id === page.options?.repoId && getRepoExecutionHostId(r) === 'local'
          )
        : null
    }
    const current = currentProjectRepo(s)
    return current && resolveProjectSource(s, current)
  })
  if (page?.kind === 'project-overview' && page.managed) {
    return page.managed
  }
  if (
    (page && page.kind !== 'project-overview') ||
    !selected ||
    getRepoExecutionHostId(selected) !== 'local'
  ) {
    return null
  }
  const repo =
    repos.find(
      (r) =>
        r.kind === 'folder' &&
        getRepoExecutionHostId(r) === 'local' &&
        projectMaterialRepoId(r.id) === selected.id
    ) ?? selected
  const known = versions.find(
    (row) =>
      row.anchorId === repo.id ||
      projectExecutionRepos(row, repos).some((item) => item.id === repo.id)
  )
  const id =
    Array.from(projectRegistrations().byId).find(([, anchor]) => anchor === repo.id)?.[0] ??
    known?.id ??
    (!repo.projectGroupId && nativeProjectManifest(repo, repos, projects, setups)
      ? `local:${repo.id}`
      : null)
  return id ? { id, view: 'overview' } : null
}
