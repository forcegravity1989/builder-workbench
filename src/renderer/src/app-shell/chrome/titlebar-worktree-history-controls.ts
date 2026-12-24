import type { UISlice } from '@/store/slices/ui/ui-slice-contract'
import { isWorkbenchShell } from '@/workbench/is-workbench-shell'
import {
  isWorkbenchGlobalPage,
  type WorkbenchViewState
} from '@/workbench/workbench-object-context'

export function shouldShowWorktreeHistoryControls(state: WorkbenchViewState): boolean {
  const { activeView } = state
  return (
    activeView === 'terminal' ||
    activeView === 'tasks' ||
    activeView === 'automations' ||
    activeView === 'artifacts' ||
    activeView === 'skills' ||
    (isWorkbenchShell() && isWorkbenchGlobalPage(state))
  )
}

/** Back/forward act on the view behind; not while Bot templates is open over it. */
export function canNavigateWorktreeHistory(
  state: WorkbenchViewState & Pick<UISlice, 'activeModal'>
): boolean {
  return state.activeModal !== 'bot-templates' && shouldShowWorktreeHistoryControls(state)
}
