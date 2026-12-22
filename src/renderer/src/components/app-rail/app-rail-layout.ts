import { isMainWindow, isSetWindow } from '@/lib/workspace/ownership/window-ownership-client'
import type { GlobalSettings } from '../../../../shared/settings/global-settings-types'
import type { UISlice } from '@/store/slices/ui/ui-slice-contract'
import { isWorkbenchShell } from '@/workbench/is-workbench-shell'
import {
  isWorkbenchGlobalPage,
  isWorkbenchObjectContext,
  type WorkbenchViewState
} from '@/workbench/workbench-object-context'

/** Matches the right sidebar's side activity bar. */
export const APP_RAIL_WIDTH = 40

/** The workspace list column; rail items that fill it point here with aria-controls. */
export const WORKSPACE_LIST_REGION_ID = 'workspace-list-region'

type AppRailSettingsState = {
  settings: Pick<GlobalSettings, 'experimentalAppRail' | 'appRailAutoHide'> | null
}

function supportsWorkbenchNavigation(): boolean {
  return isWorkbenchShell() && (isMainWindow() || isSetWindow())
}

export function selectAppRailVisible(state: AppRailSettingsState): boolean {
  return (
    state.settings?.experimentalAppRail === true &&
    (isMainWindow() || supportsWorkbenchNavigation())
  )
}

/** The rail is on but hidden off the left edge; it floats back over the content on hover or keyboard focus. */
export function selectAppRailAutoHide(state: AppRailSettingsState): boolean {
  return selectAppRailVisible(state) && state.settings?.appRailAutoHide === true
}

/** Monica's navigation lives in the list footer when it has no dedicated column. */
export function selectWorkbenchNavigationInSidebar(state: AppRailSettingsState): boolean {
  return supportsWorkbenchNavigation() && !selectAppRailVisible(state)
}

/** Width the rail takes from the layout: an auto-hidden Orca rail floats over the content and takes none. */
export function selectAppRailWidth(state: AppRailSettingsState): number {
  return selectAppRailVisible(state) && (isWorkbenchShell() || !selectAppRailAutoHide(state))
    ? APP_RAIL_WIDTH
    : 0
}

/** Pages that live on the rail below Workspaces, in this order. With the rail on, each fills the page and hides the list. */
export const APP_RAIL_DESTINATION_IDS = [
  'tasks',
  'automations',
  'artifacts',
  'skills',
  'plugins',
  'mobile'
] as const
export type AppRailDestinationId = (typeof APP_RAIL_DESTINATION_IDS)[number]

type AppRailPageState = AppRailSettingsState & WorkbenchViewState

/** A rail destination fills the page while the saved workspace list stays collapsed. */
export function selectRailPageHidesWorkspaceList(state: AppRailPageState): boolean {
  return (
    selectAppRailVisible(state) &&
    (isWorkbenchShell()
      ? isWorkbenchGlobalPage(state)
      : APP_RAIL_DESTINATION_IDS.some((id) => id === state.activeView))
  )
}

export function selectWorkspaceSidebarSupported(state: AppRailPageState): boolean {
  if (isWorkbenchShell()) {
    return (
      isWorkbenchObjectContext(state) ||
      selectRailPageHidesWorkspaceList(state) ||
      (selectWorkbenchNavigationInSidebar(state) && state.activeView !== 'settings')
    )
  }
  return (
    state.activeView !== 'settings' &&
    state.activeView !== 'activity' &&
    state.activeView !== 'space'
  )
}

/**
 * Whether the workspace list is shown. Only layout reads this; the saved `sidebarOpen` is never written for a rail
 * page, so leaving the page restores exactly what the user chose.
 */
export function selectWorkspaceListOpen(
  state: AppRailPageState & Pick<UISlice, 'sidebarOpen'>
): boolean {
  return state.sidebarOpen && !selectRailPageHidesWorkspaceList(state)
}

/** Width the rail and the workspace list take from the window together. */
export function selectLeftColumnWidth(
  state: AppRailPageState & Pick<UISlice, 'sidebarOpen' | 'sidebarWidth'>
): number {
  const listShown = selectWorkspaceSidebarSupported(state) && selectWorkspaceListOpen(state)
  return selectAppRailWidth(state) + (listShown ? state.sidebarWidth : 0)
}
