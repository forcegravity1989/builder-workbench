import React from 'react'
import { Kanban } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { TOGGLE_WORKSPACE_BOARD_EVENT } from '@/components/sidebar/workspace-board/surface/useWorkspaceBoardPanel'
import { useWorkspaceBoardOpenState } from '@/components/sidebar/workspace-board/surface/workspace-board-open-state'
import {
  APP_RAIL_ICON_SIZE,
  APP_RAIL_ICON_STROKE_WIDTH,
  AppRailButton,
  RailItem,
  useRailActionFocusFallback
} from './AppRailButton'

/** The list footer's Workspace board toggle, on the rail while the Workspaces list is in front. */
export function WorkspaceBoardRailButton({
  tabStop,
  focusFallback
}: {
  tabStop: boolean
  focusFallback?: () => HTMLButtonElement | null
}): React.JSX.Element {
  const t = useTranslate()
  const open = useWorkspaceBoardOpenState()
  const buttonRef = useRailActionFocusFallback(focusFallback)
  const label = t('auto.components.sidebar.SidebarToolbar.49f62c5665', 'Workspace board')
  return (
    <RailItem
      tooltip={
        open
          ? t('auto.components.sidebar.SidebarToolbar.a30e34eb5c', 'Close workspace board')
          : label
      }
    >
      <AppRailButton
        ref={buttonRef}
        itemId="workspaceBoard"
        icon={
          <Kanban size={APP_RAIL_ICON_SIZE} strokeWidth={APP_RAIL_ICON_STROKE_WIDTH} aria-hidden />
        }
        label={label}
        pressed={open}
        tabStop={tabStop}
        // The sidebar owns the board panel; the same event the app command and shortcut use toggles it.
        onClick={() => window.dispatchEvent(new CustomEvent(TOGGLE_WORKSPACE_BOARD_EVENT))}
      />
    </RailItem>
  )
}
