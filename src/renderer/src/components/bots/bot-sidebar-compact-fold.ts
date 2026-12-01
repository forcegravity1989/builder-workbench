import { useState } from 'react'

// Compact mode folds every bot's chats by default; an owner's expand of one bot is remembered here
// so scrolling it out of the virtualized list (a remount) does not fold it again. Turning compact
// mode off ignores this set and restores each bot's saved group fold, so non-compact is unchanged.
const expandedByKey = new Set<string>()

/** Forgets bots no longer listed, so a reused entry key cannot carry an old expand. */
export function pruneBotSidebarCompactFold(liveKeys: ReadonlySet<string>): void {
  for (const key of expandedByKey) {
    if (!liveKeys.has(key)) {
      expandedByKey.delete(key)
    }
  }
}

/** A bot entry's folded state: compact mode folds by default unless the owner expanded it; otherwise
 *  the saved group fold rules as before. */
export function resolveBotSidebarFolded(
  compactMode: boolean,
  compactExpanded: boolean,
  userFolded: boolean
): boolean {
  return compactMode ? !compactExpanded : userFolded
}

/** Whether compact mode's default fold was overridden to expanded for this bot, and its toggle. */
export function useBotSidebarCompactFold(key: string): {
  expanded: boolean
  toggle: () => void
} {
  const [expanded, setExpanded] = useState(() => expandedByKey.has(key))
  const toggle = (): void => {
    // Read the shared set, not the render's state, so a remounted row still toggles correctly.
    const next = !expandedByKey.has(key)
    if (next) {
      expandedByKey.add(key)
    } else {
      expandedByKey.delete(key)
    }
    setExpanded(next)
  }
  return { expanded, toggle }
}
