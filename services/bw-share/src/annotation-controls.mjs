export const annotationIntents = ['fix', 'change', 'question', 'approve']

// Offset plus collision padding used by the native popover.
const margin = 10 + 12

// Preference order: a later side is only reached when every earlier one is too tight.
const BROWSER_OVERLAY_SIDES = ['bottom', 'top', 'right', 'left']

/** Try all sides: Radix shifts a card back over its target if the chosen free band cannot hold it. */
export function pickBrowserOverlaySide(space, cardHeight, cardWidth = 352) {
  const vertical = cardHeight + margin
  const horizontal = cardWidth + margin
  const room = {
    bottom: space.bottom / vertical,
    top: space.top / vertical,
    right: space.right / horizontal,
    left: space.left / horizontal
  }
  const fitting = BROWSER_OVERLAY_SIDES.find((side) => room[side] >= 1)
  // When nothing fits, choose the deeper vertical band and let the host keep the card on screen rather than disabling collisions.
  return fitting ?? (room.bottom >= room.top ? 'bottom' : 'top')
}
