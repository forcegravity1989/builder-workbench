import { useAppStore } from '@/store'
import type { ExecutionHostId } from '../../../shared/execution-host/execution-host'
import type { VersionMaterialSelection } from './version-material-selection'
import type { NativeWorkspaceScope } from './version-cycle/native-workspace'
import { beginProjectWallVisit } from './wall-refresh'

export type VersionOverviewOptions = {
  milestoneOrigin?: { feature: string }
  repoId: string
  hostId: ExecutionHostId
  version: string
  workflow?: 'plan' | 'acceptance'
  selection?: VersionMaterialSelection
}

export type ManagedDestination = {
  id: string
  view: 'overview' | 'link' | 'update' | 'settings' | 'plan' | 'tasks' | 'acceptance' | 'version'
  version?: string
  goalId?: string
}

export type ProjectSource = Pick<VersionOverviewOptions, 'repoId' | 'hostId'>

export type WorkbenchGlobalPage =
  | { kind: 'wall' }
  | {
      kind: 'project-overview' | 'knowledge'
      managed?: ManagedDestination
      options: ProjectSource | null
    }

export type ProjectPage =
  | WorkbenchGlobalPage
  | { kind: 'version-overview'; options: VersionOverviewOptions }
  | { kind: 'cycle'; options: { scope: NativeWorkspaceScope; version: string } }

let trackingViewChanges = false

function trackProjectPageLifetime(): void {
  if (trackingViewChanges) {
    return
  }
  trackingViewChanges = true
  useAppStore.subscribe((state, previous) => {
    const page = state.workbenchProjectPage
    if (
      state.activeView === previous.activeView ||
      !page ||
      page !== previous.workbenchProjectPage
    ) {
      return
    }
    const overviewSettingsRoundTrip =
      page.kind === 'version-overview' &&
      ((previous.activeView === 'activity' && state.activeView === 'settings') ||
        (previous.activeView === 'settings' && state.activeView === 'activity'))
    if (!overviewSettingsRoundTrip) {
      useAppStore.setState({ workbenchProjectPage: null })
    }
  })
}

export function setProjectPage(page: ProjectPage | null): void {
  trackProjectPageLifetime()
  useAppStore.setState({ workbenchProjectPage: page })
}

export function prepareGlobalPage(page: WorkbenchGlobalPage): void {
  if (page.kind === 'wall' && getProjectPage()?.kind !== 'wall') {
    beginProjectWallVisit()
  }
}

export function restoreWorkbenchGlobalPage(page: WorkbenchGlobalPage): void {
  trackProjectPageLifetime()
  prepareGlobalPage(page)
  useAppStore.setState({
    activeView: page.kind === 'knowledge' ? 'space' : 'activity',
    workbenchProjectPage: { ...page }
  })
}

export function getProjectPage(): ProjectPage | null {
  return useAppStore.getState().workbenchProjectPage ?? null
}

export function useProjectPage(): ProjectPage | null {
  return useAppStore((state) => state.workbenchProjectPage ?? null)
}

export function subscribeProjectPage(listener: () => void): () => void {
  return useAppStore.subscribe((state, previous) => {
    if (state.workbenchProjectPage !== previous.workbenchProjectPage) {
      listener()
    }
  })
}
