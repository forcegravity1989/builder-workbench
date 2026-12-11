import type { GlobalSettings } from '../../../shared/settings/global-settings-types'
import type { HostGrouping } from '../../../shared/sidebar-list/hosts/host-section-rows'
import { isWorkbenchShell } from './is-workbench-shell'

export function showsWorkbenchVersionDirectory(settings: GlobalSettings | null): boolean {
  return isWorkbenchShell() && settings?.workbenchShowVersionDirectory !== false
}

export function getWorkbenchWorkspaceHostGrouping(
  settings: GlobalSettings | null
): HostGrouping | undefined {
  if (!isWorkbenchShell()) {
    return undefined
  }
  return settings?.workbenchMergeWorkspaceHosts === false ? 'section' : 'merge'
}
