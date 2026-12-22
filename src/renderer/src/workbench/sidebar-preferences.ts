import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import type { GlobalSettings } from '../../../shared/settings/global-settings-types'
import type { HostGrouping } from '../../../shared/sidebar-list/hosts/host-section-rows'
import { isWorkbenchShell } from './is-workbench-shell'

export function supportsWorkbenchProjectHierarchyPreference(): boolean {
  return isWorkbenchShell() && !isWebClientLocation()
}

export function showsWorkbenchVersionDirectory(settings: GlobalSettings | null): boolean {
  return isWorkbenchShell() && settings?.workbenchShowVersionDirectory !== false
}

/**
 * #1134: a hidden directory also hides its bound trees, so hiding is only allowed where the
 * switch exists to undo it. Project-scoped windows render no version area and no switch (#1115),
 * and non-Workbench shells have neither: both keep the native listing.
 */
export function canHideWorkbenchVersionBoundTrees(projectScopedWindow: boolean): boolean {
  return isWorkbenchShell() && !projectScopedWindow
}

export function getWorkbenchWorkspaceHostGrouping(
  settings: GlobalSettings | null
): HostGrouping | undefined {
  if (!isWorkbenchShell()) {
    return undefined
  }
  return settings?.workbenchMergeWorkspaceHosts === false ? 'section' : 'merge'
}
