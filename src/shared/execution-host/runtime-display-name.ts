/** Renderer-only presentation metadata. Pairing, identity and routing keep using name. */
type DisplayRow = { name?: string | null; teamHostLabel?: string }

export function runtimeDisplayName(row: DisplayRow & { name: string }): string
export function runtimeDisplayName(row: DisplayRow | null | undefined): string | undefined
export function runtimeDisplayName(row: DisplayRow | null | undefined): string | undefined {
  return row?.teamHostLabel ?? row?.name ?? undefined
}
