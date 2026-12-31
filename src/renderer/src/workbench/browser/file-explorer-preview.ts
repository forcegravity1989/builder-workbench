import { useAppStore } from '@/store/index'
import { captureEditorOpenLinkIntent } from '@/store/slices/editor/tabs/editor-open-target-group'
import type { AppState } from '@/store/types'
import { isWorkbenchShell } from '../is-workbench-shell'
import { openLinksAndPreviewsInSideTabEnabled } from './open-entry-placement'

export function openFileExplorerPreview(
  ...[file, options]: Parameters<AppState['openFile']>
): void {
  const state = useAppStore.getState()
  const { worktreeId } = file
  if (isWorkbenchShell() && openLinksAndPreviewsInSideTabEnabled(state.settings)) {
    const groupId = state.activeGroupIdByWorktree[worktreeId]
    const groups = state.groupsByWorktree[worktreeId] ?? []
    const group = groups.find((item) => item.id === groupId)
    const tabs = state.unifiedTabsByWorktree[worktreeId] ?? []
    const active = tabs.find((tab) => tab.id === group?.activeTabId)
    // A pinned file or disabled preview tabs must not send the next click back over chat.
    const reuseEditor =
      active?.contentType === 'editor' &&
      groups.length > 1 &&
      (active.isPreview ||
        groups.some((other) => {
          if (other.id === groupId) {
            return false
          }
          const type = tabs.find((tab) => tab.id === other.activeTabId)?.contentType
          return type === 'agent-session' || type === 'room' || type === 'terminal'
        }))
    if (active && !reuseEditor) {
      const intent = captureEditorOpenLinkIntent(state, worktreeId, active.id)
      state.openFileForLink(file, options, intent)
      return
    }
  }
  state.openFile(file, options)
}
