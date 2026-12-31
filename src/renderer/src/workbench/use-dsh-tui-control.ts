import { isPairedWebClientWindow } from '@/app-shell/chrome/desktop-window-chrome'
import {
  getGlobalWindowsExecutionRuntimeContext,
  getLocalProjectExecutionRuntimeContext,
  getLocalRepoProjectExecutionRuntimeContext
} from '@/runtime/hosts/preflight/local-preflight-context'
import { useAppStateValue } from '@/store/retained-views/app-state-view'
import { isWorkbenchShell } from './is-workbench-shell'

/** Local detection also covers WSL. The installer always writes to the native desktop. */
export function useDshTuiControl(local: boolean, worktreeId?: string | null, repoId?: string) {
  const desktop =
    local &&
    isWorkbenchShell() &&
    !isPairedWebClientWindow() &&
    Boolean(window.api?.agentModelConnection?.dshTui)
  return useAppStateValue((state) => {
    if (!desktop || !state.settings || state.settings.agentCmdOverrides?.dsh?.trim()) {
      return false
    }
    const platform = window.api.platform.get().platform
    if (platform !== 'win32') {
      return platform === 'darwin'
    }
    const resolution =
      (!worktreeId && repoId
        ? getLocalRepoProjectExecutionRuntimeContext(state, repoId)
        : undefined) ??
      getLocalProjectExecutionRuntimeContext(state, worktreeId) ??
      getGlobalWindowsExecutionRuntimeContext(state, worktreeId)
    return (
      !resolution ||
      (resolution.status === 'resolved' && resolution.runtime.kind === 'windows-host')
    )
  })
}
