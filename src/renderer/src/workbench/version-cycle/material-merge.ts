const conflict = Symbol('overlap')
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
function record(x: unknown): x is Record<string, unknown> {
  return !!x && typeof x === 'object' && !Array.isArray(x)
}

// Decisions are atomic. Only stable identifiers, never array positions, pair rows.
function merge(
  base: unknown,
  local: unknown,
  remote: unknown,
  key: string,
  preferLocal: boolean
): unknown {
  if (same(base, local) || same(local, remote)) {
    return remote
  }
  if (same(base, remote)) {
    return local
  }
  // A confirmation attests to the entire minutes, including when resolving a conflict locally.
  const confirmedMinutes =
    key === 'minutes' && [base, local, remote].some((value) => record(value) && value.confirmed)
  if (confirmedMinutes || key === 'decision' || key === 'planRef') {
    return preferLocal ? local : conflict
  }
  if (record(local) && record(remote) && (record(base) || base === undefined)) {
    const original = base ?? {}
    const entries: [string, unknown][] = []
    for (const field of new Set([...Object.keys(remote), ...Object.keys(local)])) {
      const value = merge(original[field], local[field], remote[field], field, preferLocal)
      if (value === conflict) {
        return preferLocal ? local : conflict
      }
      if (value !== undefined) {
        entries.push([field, value])
      }
    }
    return Object.fromEntries(entries)
  }
  if (Array.isArray(base) && Array.isArray(local) && Array.isArray(remote)) {
    const id = key === 'goals' || key === 'results' ? 'goalId' : key === 'followups' ? 'id' : null
    if (!id) {
      return preferLocal ? local : conflict
    }
    const rows = (values: Record<string, string>[]) =>
      Object.fromEntries(values.map((value) => [value[id], value]))
    const keys = (values: Record<string, string>[]) => values.map((value) => value[id])
    const order = same(keys(base), keys(remote)) ? keys(local) : keys(remote)
    const result = merge(rows(base), rows(local), rows(remote), 'rows', preferLocal)
    if (!record(result)) {
      return preferLocal ? local : conflict
    }
    return [...new Set([...order, ...Object.keys(result)])]
      .filter((k) => Object.hasOwn(result, k))
      .map((k) => result[k])
  }
  return preferLocal ? local : conflict
}

export function mergeMaterial<T>(base: T, local: T, remote: T, preferLocal = false): T | null {
  const result = merge(base, local, remote, '', preferLocal)
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: merge retains the document shape of the three inputs and the save boundary validates the result.
  return result === conflict ? null : (result as T)
}
