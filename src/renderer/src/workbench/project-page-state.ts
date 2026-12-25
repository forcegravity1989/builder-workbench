import { getRepoRowIdentity } from '@/store/repos/repo-host-identity'
import { useAppStore } from '@/store'
import { getRepoExecutionHostId } from '../../../shared/execution-host/execution-host'
import type { NativeWorkspaceScope } from './version-cycle/native-workspace'
import type { Repo } from '../../../shared/repository/repo-types'
import { currentProjectRepo, resolveProjectSource } from './project-source-resolution'
import { requestVersionSidebarFocus } from './version-sidebar-state'
import {
  getProjectPage,
  prepareGlobalPage,
  setProjectPage,
  type ProjectSource,
  type VersionOverviewOptions,
  type WorkbenchGlobalPage
} from './project-page-location'

export {
  getProjectPage,
  subscribeProjectPage,
  useProjectPage,
  type VersionOverviewOptions
} from './project-page-location'

export function openWorkbenchGlobalPage(page: WorkbenchGlobalPage): void {
  const state = useAppStore.getState()
  if (page.kind === 'knowledge') {
    state.openSpacePage('inline')
  } else {
    state.openActivityPage()
    if (useAppStore.getState().activeView !== 'activity') {
      return
    }
  }
  prepareGlobalPage(page)
  state.recordViewVisit({ kind: 'workbench-page', page })
  setProjectPage(page)
}

export function openProjectWall(): void {
  openWorkbenchGlobalPage({ kind: 'wall' })
}

export function openAddProject(): void {
  const state = useAppStore.getState()
  if (getProjectPage()?.kind === 'wall' && state.repos.length === 0) {
    state.openModal('add-repo', { stayOnProjectWall: true })
    return
  }
  state.openModal('add-repo')
}

function projectSource(repo: Repo | null): ProjectSource | null {
  return repo ? { repoId: repo.id, hostId: getRepoExecutionHostId(repo) } : null
}

export function openProjectOverview(repo?: Repo): void {
  const state = useAppStore.getState()
  const current = repo ?? currentProjectRepo(state)
  const source = current && resolveProjectSource(state, current)
  openProjectOverviewSource(source)
}

/** Keep the source already used to display a wall card. */
export function openProjectOverviewSource(source: Repo | null): void {
  openWorkbenchGlobalPage({ kind: 'project-overview', options: projectSource(source) })
  if (source) {
    requestVersionSidebarFocus(getRepoRowIdentity(source))
  }
}

export function openKnowledgePage(repo?: Repo): void {
  const state = useAppStore.getState()
  const current = currentProjectRepo(state)
  const source = repo ?? (current && resolveProjectSource(state, current, true))
  openWorkbenchGlobalPage({ kind: 'knowledge', options: projectSource(source) })
}

/** G2（P6）：版本总览按项目注册行、执行主机与版本打开，只读派生。 */
export function openVersionOverview(options: VersionOverviewOptions): void {
  useAppStore.getState().openActivityPage()
  setProjectPage({ kind: 'version-overview', options: { ...options } })
}

export function openCycleProject(scope: NativeWorkspaceScope, version: string): void {
  useAppStore.getState().openArtifactsPage()
  setProjectPage({ kind: 'cycle', options: { scope, version } })
}

export function closeProjectPage(): void {
  if (getProjectPage()) {
    setProjectPage(null)
  }
}
