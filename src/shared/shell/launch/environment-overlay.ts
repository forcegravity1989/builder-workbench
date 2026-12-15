/** Windows children select the first sorted alias, so configured names must replace every alias. */
export function overlayEnvironmentVariables<T extends string | undefined>(
  base: Readonly<Record<string, T>>,
  overrides: Readonly<Record<string, T>> | undefined,
  platform: NodeJS.Platform
): Record<string, T> {
  if (platform !== 'win32') {
    return { ...base, ...overrides }
  }
  const normalized: Record<string, T> = {}
  for (const [key, value] of Object.entries(overrides ?? {})) {
    normalized[key.toUpperCase()] = value
  }
  const overlaid = new Set(Object.keys(normalized))
  const merged = { ...base }
  for (const key of Object.keys(merged)) {
    if (overlaid.has(key.toUpperCase())) {
      delete merged[key]
    }
  }
  return { ...merged, ...normalized }
}

/** Use the supplied spelling while replacing inherited aliases. */
export function overlayWindowsEnvironment<T extends string | undefined>(
  base: Readonly<Record<string, T>>,
  overrides: Readonly<Record<string, T>> | undefined
): Record<string, T> {
  if (!overrides) {
    return { ...base }
  }
  const byName = new Map(
    Object.entries(overrides).map(([key, value]) => [key.toUpperCase(), [key, value] as const])
  )
  const next = { ...base }
  for (const key of Object.keys(next)) {
    if (byName.has(key.toUpperCase())) {
      delete next[key]
    }
  }
  return { ...next, ...Object.fromEntries(byName.values()) }
}

export function deleteEnvironmentVariables(
  env: NodeJS.ProcessEnv,
  keys: Iterable<string>,
  platform: NodeJS.Platform = process.platform
): void {
  if (platform !== 'win32') {
    for (const key of keys) {
      delete env[key]
    }
    return
  }
  const names = new Set(Array.from(keys, (key) => key.toUpperCase()))
  for (const key of Object.keys(env)) {
    if (names.has(key.toUpperCase())) {
      delete env[key]
    }
  }
}
