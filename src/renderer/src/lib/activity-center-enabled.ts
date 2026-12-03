import type { AppState } from '@/store/types'
import { isWorkbenchShell } from '@/workbench/is-workbench-shell'

/**
 * The Activity Center inbox (a rail button with its dot, the inbox list, and jumps to a workspace leaving it):
 * requires the experimental Activity Center and a visible rail.
 */
export function selectActivityInboxEnabled(state: Pick<AppState, 'settings'>): boolean {
  return (
    state.settings?.experimentalActivityCenter === true &&
    (isWorkbenchShell() || state.settings?.experimentalAppRail === true)
  )
}
