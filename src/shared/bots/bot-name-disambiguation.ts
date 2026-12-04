// Bots named alike are hard to tell apart at a glance: a row whose name another listed bot also
// holds shows its place among them. The oldest keeps the bare name; the rest are 2, 3, … by age,
// matching how a new bot without a name becomes "New bot 2" (newBotName).

/** The least a row needs for the numbering: its key, the name shown, and when it was made. */
export type DisambiguableBot = {
  /** The row's stable key; the caller looks the ordinal up by it. */
  key: string
  name: string
  createdAt: number
}

/**
 * For each bot whose display name more than one listed bot shares, the number its row shows beside
 * the name: 2 for the second-oldest bot of that name, 3 for the third, and so on. The oldest of a
 * shared name, and every bot whose name is unique, are absent. Grouping ignores case and surrounding
 * spaces; ties in age are broken by key so the marks never swap between renders.
 */
export function duplicateNameOrdinals(
  bots: readonly DisambiguableBot[]
): ReadonlyMap<string, number> {
  const groups = new Map<string, DisambiguableBot[]>()
  for (const bot of bots) {
    const name = bot.name.trim().toLowerCase()
    const group = groups.get(name)
    if (group) {
      group.push(bot)
    } else {
      groups.set(name, [bot])
    }
  }
  const ordinals = new Map<string, number>()
  for (const group of groups.values()) {
    if (group.length < 2) {
      continue
    }
    const ordered = [...group].sort(
      (a, b) => a.createdAt - b.createdAt || a.key.localeCompare(b.key)
    )
    for (let index = 1; index < ordered.length; index += 1) {
      ordinals.set(ordered[index]!.key, index + 1)
    }
  }
  return ordinals
}
