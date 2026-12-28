export const TEAM_GROUP_STORAGE_KEY = 'bw:team-group-id'
export const TEAM_SPACE_STORAGE_KEY = 'bw:team-space-id'
export const TEAM_NAME_STORAGE_KEY = 'bw:team-name'
export const TEAM_BINDINGS_STORAGE_KEY = 'bw:team-bindings'

export type StoredTeamBinding = { groupId: string; spaceId: string; name: string }

type KeyValueStorage = {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

const NUMERIC_ID = /^\d{1,32}$/

export function readStoredPrimaryTeamBinding(storage: KeyValueStorage): StoredTeamBinding {
  const groupId = storage.getItem(TEAM_GROUP_STORAGE_KEY) ?? ''
  const spaceId = storage.getItem(TEAM_SPACE_STORAGE_KEY) ?? ''
  return {
    groupId,
    spaceId,
    name: normalizeTeamName(storage.getItem(TEAM_NAME_STORAGE_KEY), groupId)
  }
}

export function readStoredTeamBindings(storage: KeyValueStorage): StoredTeamBinding[] {
  const primary = readStoredPrimaryTeamBinding(storage)
  const bindings = primary.groupId && primary.spaceId ? [primary] : []
  try {
    const saved: unknown = JSON.parse(storage.getItem(TEAM_BINDINGS_STORAGE_KEY) ?? '[]')
    if (Array.isArray(saved)) {
      for (const binding of saved) {
        if (
          binding &&
          typeof binding.groupId === 'string' &&
          NUMERIC_ID.test(binding.groupId) &&
          typeof binding.spaceId === 'string' &&
          NUMERIC_ID.test(binding.spaceId) &&
          (binding.name === undefined || typeof binding.name === 'string') &&
          !bindings.some(
            ({ groupId, spaceId }) => groupId === binding.groupId || spaceId === binding.spaceId
          )
        ) {
          bindings.push({
            groupId: binding.groupId,
            spaceId: binding.spaceId,
            name: normalizeTeamName(binding.name, binding.groupId)
          })
        }
      }
    }
  } catch {
    // A damaged list must not hide the legacy binding.
  }
  return bindings
}

export function backfillStoredTeamBindingName(
  storage: KeyValueStorage,
  groupId: string,
  spaceId: string,
  name: string
): boolean {
  const normalized = normalizeTeamName(name, groupId)
  if (!normalized) {
    return false
  }
  const primary = readStoredPrimaryTeamBinding(storage)
  if (primary.groupId === groupId && primary.spaceId === spaceId) {
    if (primary.name === normalized) {
      return false
    }
    storage.setItem(TEAM_NAME_STORAGE_KEY, normalized)
    return true
  }
  const additional = readStoredTeamBindings(storage).filter(
    (team) => team.groupId !== primary.groupId
  )
  const index = additional.findIndex((team) => team.groupId === groupId && team.spaceId === spaceId)
  if (index === -1 || additional[index].name === normalized) {
    return false
  }
  additional[index] = { ...additional[index], name: normalized }
  storage.setItem(TEAM_BINDINGS_STORAGE_KEY, JSON.stringify(additional))
  return true
}

export function isPlaceholderTeamName(name: string | null | undefined, groupId: string): boolean {
  const trimmed = typeof name === 'string' ? name.trim() : ''
  if (!trimmed) {
    return true
  }
  const normalizedGroupId = groupId.trim()
  if (!normalizedGroupId) {
    return false
  }
  return (
    trimmed === normalizedGroupId ||
    trimmed === `群 ${normalizedGroupId}` ||
    trimmed === `群${normalizedGroupId}`
  )
}

const NAMED_HTML_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' '
}

const HTML_ENTITY_RE = /&(?:(amp|lt|gt|quot|apos|nbsp)|#(\d+)|#x([0-9a-fA-F]+));/gi

/** Single-pass decode of HTML entities returned by OneBox/WeLink group APIs (e.g. `&amp;`, `&#39;`, `&#x2f;`). */
export function decodeTeamNameEntities(value: string): string {
  if (!value.includes('&')) {
    return value
  }
  return value.replace(
    HTML_ENTITY_RE,
    (match, named: string | undefined, dec: string | undefined, hex: string | undefined) => {
      if (named) {
        return NAMED_HTML_ENTITIES[named.toLowerCase()] ?? match
      }
      const codePoint = dec ? Number.parseInt(dec, 10) : hex ? Number.parseInt(hex, 16) : Number.NaN
      if (
        !Number.isInteger(codePoint) ||
        codePoint < 0x20 ||
        codePoint > 0x10ffff ||
        (codePoint >= 0xd800 && codePoint <= 0xdfff)
      ) {
        return match
      }
      return String.fromCodePoint(codePoint)
    }
  )
}

export function normalizeTeamName(name: string | null | undefined, groupId: string): string {
  const trimmed = typeof name === 'string' ? decodeTeamNameEntities(name).trim() : ''
  return isPlaceholderTeamName(trimmed, groupId) ? '' : trimmed
}

export function formatTeamDisplayName(binding: { groupId: string; name?: string | null }): string {
  const normalized = normalizeTeamName(binding.name, binding.groupId)
  return normalized || `群 ${binding.groupId}`
}

function toNumericGroupId(value: unknown): string | null {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) {
    return String(value)
  }
  if (typeof value === 'string' && NUMERIC_ID.test(value.trim())) {
    return value.trim()
  }
  return null
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function extractConversationList(payload: unknown): unknown[] {
  if (Array.isArray(payload)) {
    return payload
  }
  if (!isRecord(payload)) {
    return []
  }
  for (const key of ['conversation_info', 'conversations', 'data', 'respData']) {
    const candidate = payload[key]
    if (Array.isArray(candidate)) {
      return candidate
    }
  }
  return []
}

function parseJsonValue(text: string): unknown {
  return JSON.parse(text)
}

function parseJsonLoose(stdout: string): unknown {
  try {
    return parseJsonValue(stdout)
  } catch {
    const start = stdout.indexOf('{')
    const end = stdout.lastIndexOf('}')
    if (start !== -1 && end > start) {
      try {
        return parseJsonValue(stdout.slice(start, end + 1))
      } catch {
        // Fall through to array extraction.
      }
    }
    const arrayStart = stdout.indexOf('[')
    const arrayEnd = stdout.lastIndexOf(']')
    if (arrayStart !== -1 && arrayEnd > arrayStart) {
      try {
        return parseJsonValue(stdout.slice(arrayStart, arrayEnd + 1))
      } catch {
        return null
      }
    }
    return null
  }
}

export function parseRecentConversationGroupNames(stdout: string): Map<string, string> {
  const names = new Map<string, string>()
  const items = extractConversationList(parseJsonLoose(stdout))
  for (const raw of items) {
    if (!isRecord(raw)) {
      continue
    }
    const groupId = toNumericGroupId(raw.group_id ?? raw.groupId)
    if (!groupId) {
      continue
    }
    const rawName =
      typeof raw.group_name === 'string'
        ? raw.group_name
        : typeof raw.groupName === 'string'
          ? raw.groupName
          : ''
    const normalized = normalizeTeamName(rawName, groupId)
    if (normalized) {
      names.set(groupId, normalized)
    }
  }
  return names
}
