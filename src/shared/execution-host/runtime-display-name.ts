/** Renderer-only presentation metadata. Pairing, identity and routing keep using name. */
type DisplayRow = { name?: string | null; teamHostLabel?: string }

export function runtimeTeamHostLabel(row: DisplayRow | null | undefined): string | undefined {
  return row?.teamHostLabel
}

export function runtimeDisplayName(row: DisplayRow & { name: string }): string
export function runtimeDisplayName(row: DisplayRow | null | undefined): string | undefined
export function runtimeDisplayName(row: DisplayRow | null | undefined): string | undefined {
  return runtimeTeamHostLabel(row) ?? row?.name ?? undefined
}
