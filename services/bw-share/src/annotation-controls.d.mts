export const annotationIntents: readonly ['fix', 'change', 'question', 'approve']
type Side = 'top' | 'bottom' | 'left' | 'right'
export function pickBrowserOverlaySide(
  space: Record<Side, number>,
  cardHeight: number,
  cardWidth?: number
): Side
