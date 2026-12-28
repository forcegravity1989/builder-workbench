import type { BrowserSlice, BrowserSliceGet, BrowserSliceSet } from '../browser-slice-contract'

import { findWorkspace } from '../pages/browser-page-records'
import { sendBrowserLayoutCommand } from '../tabs/browser-layout-owner-commands'
import { supersedeW3InitialNavigation } from './browser-w3-initial-navigation'
import { reconcileBrowserProfileGuests } from './browser-profile-guest-reconciliation'

export function createBrowserProfileSwitchActions(
  set: BrowserSliceSet,
  get: BrowserSliceGet
): Pick<BrowserSlice, 'switchBrowserTabProfile'> {
  return {
    switchBrowserTabProfile: (workspaceId, profileId, sessionPartition, onSettled) => {
      if (!onSettled) {
        for (const page of get().browserPagesByWorkspace[workspaceId] ?? []) {
          supersedeW3InitialNavigation(page.id)
        }
      }
      const finishSwitch = (): void => {
        reconcileBrowserProfileGuests(get, workspaceId)
        onSettled?.(true)
      }
      const switchHere = (): void => {
        set((s) => {
          for (const [worktreeId, tabs] of Object.entries(s.browserTabsByWorktree)) {
            const tabIndex = tabs.findIndex((t) => t.id === workspaceId)
            if (tabIndex !== -1) {
              const updatedTabs = [...tabs]
              updatedTabs[tabIndex] = {
                ...updatedTabs[tabIndex],
                sessionProfileId: profileId,
                sessionPartition: sessionPartition ?? null
              }
              return {
                browserTabsByWorktree: {
                  ...s.browserTabsByWorktree,
                  [worktreeId]: updatedTabs
                }
              }
            }
          }
          return s
        })
        finishSwitch()
      }
      // Main switches the tab's profile; its frame shows the change.
      const tab = findWorkspace(get().browserTabsByWorktree, workspaceId)
      if (
        tab &&
        sendBrowserLayoutCommand(
          get,
          tab.worktreeId,
          {
            type: 'setBrowserTabProfile',
            browserTabId: workspaceId,
            profileId,
            sessionPartition: sessionPartition ?? null
          },
          { here: switchHere, shown: finishSwitch, refused: () => onSettled?.(false) }
        )
      ) {
        return
      }
      switchHere()
    }
  }
}
