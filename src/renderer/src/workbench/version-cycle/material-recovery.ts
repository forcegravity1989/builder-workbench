import type {
  VersionDocumentIdentity,
  VersionDocumentSnapshot
} from '../../../../shared/workbench/version-document'
import type { MaterialDraft } from './material-draft'

/** Restore only unsaved edits. A damaged cache must never mask the host document. */
export function recoverMaterial<T extends VersionDocumentIdentity>(
  key: string,
  version: string,
  host: VersionDocumentSnapshot<T> | null,
  parse: (value: unknown) => T
): MaterialDraft<T> | null {
  const clean = host
    ? { document: host.document, expectedRevision: host.revision, dirty: false }
    : null
  try {
    const raw = localStorage.getItem(key) ?? sessionStorage.getItem(key)
    if (!raw) {
      return clean
    }
    try {
      const value = JSON.parse(raw)
      if (value.dirty === false) {
        return clean
      }
      const document = parse(value.document)
      const base = value.base ? parse(value.base) : undefined
      const revision = value.expectedRevision
      if (
        value.dirty !== true ||
        document.version !== version ||
        (host && host.document.cycleId !== document.cycleId) ||
        (base && (base.version !== version || base.cycleId !== document.cycleId)) ||
        (revision !== null &&
          !(typeof revision === 'string' && /^sha256:[a-f0-9]{64}$/.test(revision)))
      ) {
        throw new Error('草稿与当前材料不符')
      }
      const changed = revision !== (host?.revision ?? null)
      return {
        document,
        dirty: true,
        expectedRevision: revision,
        base: changed ? base : host?.document,
        ...(changed ? { remote: host, error: '材料已更新，已保留你的输入。' } : {})
      }
    } catch {
      localStorage.setItem(`${key}:unreadable`, raw)
    }
  } catch {
    /* A disabled storage area does not invalidate a host read. */
  }
  return clean
}

export function persistMaterial<T>(key: string, value: MaterialDraft<T> | null) {
  if (value?.dirty) {
    localStorage.setItem(key, JSON.stringify(value))
  } else {
    localStorage.removeItem(key)
  }
  sessionStorage.removeItem(key)
}
