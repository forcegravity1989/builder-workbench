// Grant changes are private to the paired device, even on shared links.
const listeners = new Map<string, Set<() => void>>()
export function onRuntimeAccessChange(id: string, notify: () => void): () => void {
  const group = listeners.get(id) ?? new Set()
  group.add(notify)
  listeners.set(id, group)
  return () => {
    if (group.delete(notify) && !group.size) {
      listeners.delete(id)
    }
  }
}
export function notifyRuntimeAccessChange(id: string): void {
  for (const notify of listeners.get(id) ?? []) {
    try {
      notify()
    } catch (error) {
      console.warn('Failed to notify paired client of access change', error)
    }
  }
}
