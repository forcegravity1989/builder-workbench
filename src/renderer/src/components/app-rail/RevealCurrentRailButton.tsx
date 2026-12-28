import React from 'react'
import { Crosshair } from 'lucide-react'
import { useRevealCurrentControl } from '@/components/sidebar/worktree-list/navigation/ScrollToCurrentWorkspaceToolbarButton'
import {
  APP_RAIL_ICON_SIZE,
  APP_RAIL_ICON_STROKE_WIDTH,
  AppRailButton,
  RailItem,
  useRailActionFocusFallback
} from './AppRailButton'

export function RevealCurrentRailButton({
  tabStop,
  focusFallback
}: {
  tabStop: boolean
  focusFallback?: () => HTMLButtonElement | null
}): React.JSX.Element {
  const control = useRevealCurrentControl()
  const unavailable = control.reasonText !== null
  const buttonRef = useRailActionFocusFallback(focusFallback)
  return (
    <RailItem tooltip={control.tooltip}>
      {/* aria-disabled, not disabled: it keeps focus and hover, so its tooltip can say why. */}
      <AppRailButton
        ref={buttonRef}
        itemId="revealCurrent"
        icon={
          <Crosshair
            size={APP_RAIL_ICON_SIZE}
            strokeWidth={APP_RAIL_ICON_STROKE_WIDTH}
            aria-hidden
          />
        }
        label={control.ariaLabel}
        tabStop={tabStop}
        aria-disabled={unavailable || undefined}
        onClick={control.onClick}
        // Off reads as off: no pointer and a mark that stays dim on hover.
        className={
          unavailable
            ? 'cursor-default hover:bg-transparent [&>svg]:opacity-40 hover:[&>svg]:opacity-40'
            : undefined
        }
      />
    </RailItem>
  )
}
