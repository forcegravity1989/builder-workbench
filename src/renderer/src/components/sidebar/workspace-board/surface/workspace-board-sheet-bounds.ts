import { trackSidebarLiveWidth } from '../../chrome/sidebar-live-width'

const MIN_DOCKED_BOARD_WIDTH = 320
const BOARD_RIGHT_EDGE = '--workspace-board-right-edge'
const MONICA_RIGHT_SIDEBAR = 'data-workspace-board-right-sidebar'

export function trackWorkspaceBoardBounds(element: HTMLElement | null): (() => void) | undefined {
  return trackBoardBounds(element, false)
}

export function trackMonicaWorkspaceBoardBounds(
  element: HTMLElement | null
): (() => void) | undefined {
  return trackBoardBounds(element, true)
}

function trackBoardBounds(
  element: HTMLElement | null,
  windowEdgeUnlessRightSidebar: boolean
): (() => void) | undefined {
  if (!element) {
    return
  }

  const stopTrackingSidebar = trackSidebarLiveWidth(element)
  const workspace = element.ownerDocument.querySelector('[data-workspace-shell-content]')
  if (!workspace) {
    return stopTrackingSidebar
  }

  let lastRightEdge: string | null = null
  const syncRightEdge = (): void => {
    const next =
      !windowEdgeUnlessRightSidebar || workspace.hasAttribute(MONICA_RIGHT_SIDEBAR)
        ? `${workspace.getBoundingClientRect().right}px`
        : '100vw'
    if (next === lastRightEdge) {
      return
    }
    lastRightEdge = next
    element.style.setProperty(BOARD_RIGHT_EDGE, next)
  }
  const resizeObserver = new ResizeObserver(syncRightEdge)
  resizeObserver.observe(workspace)
  const boundaryObserver = windowEdgeUnlessRightSidebar ? new MutationObserver(syncRightEdge) : null
  boundaryObserver?.observe(workspace, { attributeFilter: [MONICA_RIGHT_SIDEBAR] })
  return () => {
    resizeObserver.disconnect()
    boundaryObserver?.disconnect()
    stopTrackingSidebar?.()
  }
}

/** Ends the sheet at the tracked right edge; without it the width falls back to the viewport. */
export function workspaceBoardSheetWidth(drawerLeftCss: string, useExactBounds = false): string {
  if (useExactBounds) {
    return `max(0px, var(${BOARD_RIGHT_EDGE}, 100vw) - ${drawerLeftCss})`
  }
  return `min(max(var(${BOARD_RIGHT_EDGE}, 100vw) - ${drawerLeftCss}, ${MIN_DOCKED_BOARD_WIDTH}px), 100vw - ${drawerLeftCss}, 1294px)`
}
