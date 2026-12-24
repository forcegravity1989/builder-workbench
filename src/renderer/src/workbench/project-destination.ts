import { projectTaskRepos } from './shared-task-selection'
import { readProjectIssues } from './shared-project-issues'
import { openVersionTasksPage, versionTaskRepoProvider } from './task-scope-load'
import { goalOrdinal } from './version-labels'
import { useAppStore } from '@/store'
import { getProjectHostSetupProjectionFromState } from '@/store/projects/project-host-setup-selector'
import { getRepoExecutionHostId } from '../../../shared/execution-host/execution-host'
import { projectMaterialRepoId } from '../../../shared/workbench/project-material'
import { resolveReferenceRepo } from './task-reference-repo'
import { nativeProjectManifest, projectRepositoryKey } from '../../../shared/workbench/team-project'
import { closeProjectPage, getProjectPage, openWorkbenchGlobalPage } from './project-page-state'
import { useProjectPage, type ManagedDestination } from './project-page-location'
import { currentProjectRepo, resolveProjectSource } from './project-source-resolution'
import {
  editableProjectId,
  rememberProjectAddress,
  publishLocalProject,
  useNavigableProjectVersions,
  useEmptyFolderSources,
  projectExecutionRepos,
  sharedProjectVersions
} from './shared-project-versions'

export function openManagedProject(
  sourceId: string,
  view: ManagedDestination['view'] = 'overview',
  version?: string,
  goalId?: string
) {
  const id = editableProjectId(sourceId)
  const anchorId = id.slice(6)
  const open = () =>
    openWorkbenchGlobalPage({
      kind: 'project-overview',
      options: {
        hostId: 'local',
        repoId: anchorId.startsWith('shared:') ? projectMaterialRepoId(anchorId) : anchorId
      },
      managed: { id, view, version, goalId }
    })
  const project = view === 'tasks' && version ? sharedProjectVersions(id) : undefined
  if (view === 'tasks' && version && !project && anchorId.startsWith('shared:')) {
    const origin = getProjectPage()
    const viewAtOpen = useAppStore.getState().activeView
    const current = () =>
      useAppStore.getState().activeView === viewAtOpen && getProjectPage() === origin
    void import('./managed-project-copy')
      .then(async ({ readManagedCopy, virtualAddress }) => {
        const address = virtualAddress(anchorId)
        if (!address) {
          throw new Error('无法识别团队项目。')
        }
        const { record, virtual } = await readManagedCopy(anchorId, undefined, true)
        const { decode } = await import('./shared-project-data')
        const data = decode(record)
        if (!current()) {
          return
        }
        rememberProjectAddress(address, anchorId)
        publishLocalProject(data, anchorId, virtual)
        openManagedProject(id, view, version, goalId)
      })
      .catch(() => {
        if (current()) {
          open()
        }
      })
    return
  }
  const plan = project?.plans.find((row) => row.version === version)
  if (!project || !plan) {
    open()
    return
  }

  // Orca's picker needs a registered repo for every source. Keep Issues
  // visible with their open or clone action when only a subset is available.
  const sources = () => {
    const latest = sharedProjectVersions(id)
    return latest ? projectTaskRepos(latest, useAppStore.getState().repos) : []
  }
  const repos = sources()
  if (
    !repos.length ||
    repos.length !== project.repositories.length ||
    repos.some((repo) => versionTaskRepoProvider(repo) !== versionTaskRepoProvider(repos[0]))
  ) {
    open()
    return
  }
  const origin = getProjectPage()
  const viewAtOpen = useAppStore.getState().activeView
  const current = () =>
    useAppStore.getState().activeView === viewAtOpen &&
    getProjectPage() === origin &&
    sharedProjectVersions(id)?.associationKey === project.associationKey
  void readProjectIssues(id, plan.version)
    .then((list) => {
      if (!current()) {
        return
      }
      const linked = new Set(sources().map((repo) => repo.id))
      const allRepos = useAppStore.getState().repos
      const expected = new Map(repos.map((repo) => [projectRepositoryKey(repo), repo.id]))
      const home = {
        repoId: repos[0].id,
        hostId: 'local' as const,
        projectRepoIds: repos.map((repo) => repo.id)
      }
      const goalIndex = plan.goals.findIndex((goal) => goal.goalId === goalId)
      if (
        list.failures.length ||
        list.issues.some(({ reference }) => {
          const resolved = resolveReferenceRepo({ repos: () => allRepos }, home, reference)
          return !resolved || expected.get(reference.repository) !== resolved.id
        }) ||
        sharedProjectVersions(id)?.revision !== project.revision ||
        (goalId && goalIndex === -1) ||
        repos.some((repo) => !linked.has(repo.id))
      ) {
        open()
        return
      }
      openVersionTasksPage({
        project: { cycleId: plan.cycleId, repos },
        version: plan.version,
        homeHostId: 'local',
        homeRepoId: repos[0].id,
        goal: goalId
          ? { goalId, label: `${goalOrdinal(goalIndex)} · ${plan.goals[goalIndex].title}` }
          : null,
        references: list.issues.map((t) => t.reference)
      })
      closeProjectPage()
    })
    .catch(() => {
      if (current()) {
        open()
      }
    })
}

export function useManagedDestination(): ManagedDestination | null {
  const page = useProjectPage()
  const repos = useAppStore((s) => s.repos)
  const { projects, setups } = useAppStore(getProjectHostSetupProjectionFromState)
  const versions = useNavigableProjectVersions()
  const folderSources = useEmptyFolderSources()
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
      (row.anchorId && projectMaterialRepoId(row.anchorId) === repo.id) ||
      projectExecutionRepos(row, repos).some((item) => item.id === repo.id)
  )
  const id =
    folderSources.get(repo.id) ??
    known?.id ??
    (!repo.projectGroupId && nativeProjectManifest(repo, repos, projects, setups)
      ? `local:${repo.id}`
      : null)
  return id ? { id: editableProjectId(id), view: 'overview' } : null
}
