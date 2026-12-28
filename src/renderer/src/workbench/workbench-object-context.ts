import type { UISlice } from '@/store/slices/ui/ui-slice-contract'

export type WorkbenchViewState = Pick<UISlice, 'activeView'> &
  Partial<Pick<UISlice, 'taskPageData' | 'workbenchProjectPage'>>

export function isWorkbenchObjectContext(state: WorkbenchViewState): boolean {
  const { activeView, taskPageData, workbenchProjectPage } = state
  return (
    activeView === 'terminal' ||
    activeView === 'artifacts' ||
    (activeView === 'activity' && workbenchProjectPage?.kind === 'version-overview') ||
    (activeView === 'tasks' && Boolean(taskPageData?.workbenchTaskScope?.version))
  )
}

export function isWorkbenchGlobalPage(state: WorkbenchViewState): boolean {
  const { activeView } = state
  return (
    activeView === 'automations' ||
    activeView === 'space' ||
    ((activeView === 'activity' || activeView === 'tasks') && !isWorkbenchObjectContext(state))
  )
}
