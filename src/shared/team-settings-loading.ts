import type { TeamDirectory } from './team-directory'

export type WelinkOperation =
  | 'initial-load'
  | 'revalidate'
  | 'refresh'
  | 'switch'
  | 'bind'
  | 'save'
  | 'group-list'
  | 'group-resolve'

export type WelinkWaitPhase = 'fast' | 'slow' | 'very-slow'

export type WelinkWaitState = {
  operation: WelinkOperation
  phase: WelinkWaitPhase
  elapsedMs: number
  elapsedSeconds: number
  message: string
  tone: 'neutral' | 'warm'
}

export const WELINK_SLOW_THRESHOLD_MS = 2_000
export const WELINK_VERY_SLOW_THRESHOLD_MS = 6_000
export const TEAM_DIRECTORY_CACHE_STORAGE_KEY = 'bw:team-directory-cache:v1'
export const TEAM_DIRECTORY_CACHE_MAX_AGE_MS = 24 * 60 * 60 * 1000
export const TEAM_DIRECTORY_CACHE_MAX_ENTRIES = 16

export type CachedTeamDirectoryEntry = {
  directory: TeamDirectory
  fileId: string | null
  currentMemberId: string | null
  cachedAt: number
}

export function teamDirectoryCacheKey(groupId: string, spaceId: string): string {
  return `${groupId.trim()}|${spaceId.trim()}`
}

export function classifyWelinkWaitPhase(elapsedMs: number): WelinkWaitPhase {
  if (elapsedMs >= WELINK_VERY_SLOW_THRESHOLD_MS) {
    return 'very-slow'
  }
  if (elapsedMs >= WELINK_SLOW_THRESHOLD_MS) {
    return 'slow'
  }
  return 'fast'
}

export function resolveWelinkWaitState(
  operation: WelinkOperation,
  elapsedMs: number
): WelinkWaitState {
  const safeElapsed = Math.max(0, Math.floor(elapsedMs))
  const phase = classifyWelinkWaitPhase(safeElapsed)
  const elapsedSeconds = Math.max(1, Math.floor(safeElapsed / 1_000))
  const tone: 'neutral' | 'warm' = phase === 'fast' ? 'neutral' : 'warm'

  let message: string
  switch (operation) {
    case 'initial-load':
      if (phase === 'fast') {
        message = '正在连接 WeLink 拉取团队数据…'
      } else if (phase === 'slow') {
        message = 'WeLink 响应较慢，正在拉取群成员与群空间配置…'
      } else {
        message = `仍在等待 WeLink 返回（已等待 ${elapsedSeconds}s），可随时关闭弹窗…`
      }
      break
    case 'revalidate':
    case 'refresh':
      if (phase === 'fast') {
        message = '正在从 WeLink 同步最新成员与空间配置…'
      } else if (phase === 'slow') {
        message = 'WeLink 响应较慢，正在同步最新成员与空间配置…'
      } else {
        message = `仍在等待 WeLink 返回（已等待 ${elapsedSeconds}s），可继续浏览或随时关闭…`
      }
      break
    case 'switch':
    case 'bind':
      if (phase === 'fast') {
        message = '正在连接 WeLink 读取目标团队目录…'
      } else if (phase === 'slow') {
        message = 'WeLink 响应较慢，正在拉取目标群成员与空间配置…'
      } else {
        message = `仍在等待 WeLink 返回（已等待 ${elapsedSeconds}s），可继续等待或取消…`
      }
      break
    case 'save':
      if (phase === 'fast') {
        message = '正在写入 WeLink 群空间…'
      } else if (phase === 'slow') {
        message = 'WeLink 群空间响应较慢，正在写入配置…'
      } else {
        message = `仍在等待 WeLink 群空间确认（已等待 ${elapsedSeconds}s），请稍候…`
      }
      break
    case 'group-list':
      if (phase === 'fast') {
        message = '正在从 WeLink 拉取可见群列表…'
      } else if (phase === 'slow') {
        message = 'WeLink 响应较慢，正在拉取可见群空间列表…'
      } else {
        message = `仍在等待 WeLink 返回群列表（已等待 ${elapsedSeconds}s）…`
      }
      break
    case 'group-resolve':
      if (phase === 'fast') {
        message = '正在从 WeLink 获取群空间信息…'
      } else if (phase === 'slow') {
        message = 'WeLink 响应较慢，正在解析群 ID…'
      } else {
        message = `仍在等待 WeLink 返回群信息（已等待 ${elapsedSeconds}s）…`
      }
      break
  }

  return {
    operation,
    phase,
    elapsedMs: safeElapsed,
    elapsedSeconds,
    message,
    tone
  }
}

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>

function isValidCachedEntry(value: unknown): value is CachedTeamDirectoryEntry {
  if (!value || typeof value !== 'object') {
    return false
  }
  const candidate = value as Partial<CachedTeamDirectoryEntry>
  if (typeof candidate.cachedAt !== 'number' || !Number.isFinite(candidate.cachedAt)) {
    return false
  }
  if (candidate.fileId !== null && typeof candidate.fileId !== 'string') {
    return false
  }
  if (candidate.currentMemberId !== null && typeof candidate.currentMemberId !== 'string') {
    return false
  }
  const dir = candidate.directory as Partial<TeamDirectory> | undefined
  if (
    !dir ||
    typeof dir !== 'object' ||
    dir.schema_version !== 1 ||
    typeof dir.team_group_id !== 'string' ||
    typeof dir.team_space_id !== 'string' ||
    !Array.isArray(dir.hosts) ||
    !Array.isArray(dir.projects)
  ) {
    return false
  }
  return true
}

export class TeamDirectorySwrCache {
  private readonly memory = new Map<string, CachedTeamDirectoryEntry>()

  read(
    groupId: string,
    spaceId: string,
    options?: { storage?: StorageLike | null; now?: number; maxAgeMs?: number }
  ): CachedTeamDirectoryEntry | null {
    const key = teamDirectoryCacheKey(groupId, spaceId)
    const now = options?.now ?? Date.now()
    const maxAgeMs = options?.maxAgeMs ?? TEAM_DIRECTORY_CACHE_MAX_AGE_MS

    const mem = this.memory.get(key)
    if (mem) {
      if (now - mem.cachedAt <= maxAgeMs) {
        return mem
      }
      this.memory.delete(key)
    }

    const persisted = this.readAllFromStorage(options?.storage)
    const entry = persisted[key]
    if (!entry || now - entry.cachedAt > maxAgeMs) {
      return null
    }
    this.memory.set(key, entry)
    return entry
  }

  write(
    groupId: string,
    spaceId: string,
    entry: Omit<CachedTeamDirectoryEntry, 'cachedAt'> & { cachedAt?: number },
    options?: { storage?: StorageLike | null; now?: number }
  ): CachedTeamDirectoryEntry {
    const key = teamDirectoryCacheKey(groupId, spaceId)
    const record: CachedTeamDirectoryEntry = {
      directory: entry.directory,
      fileId: entry.fileId,
      currentMemberId: entry.currentMemberId,
      cachedAt: entry.cachedAt ?? options?.now ?? Date.now()
    }
    this.memory.set(key, record)
    this.trimMemory()

    const storage = options?.storage
    if (storage) {
      const persisted = this.readAllFromStorage(storage)
      persisted[key] = record
      const trimmed = this.trimRecordMap(persisted)
      try {
        storage.setItem(TEAM_DIRECTORY_CACHE_STORAGE_KEY, JSON.stringify(trimmed))
      } catch {
        // Ignore storage quota or privacy-mode errors; memory cache stays active.
      }
    }
    return record
  }

  invalidate(groupId: string, spaceId: string, options?: { storage?: StorageLike | null }): void {
    const key = teamDirectoryCacheKey(groupId, spaceId)
    this.memory.delete(key)
    const storage = options?.storage
    if (!storage) {
      return
    }
    const persisted = this.readAllFromStorage(storage)
    if (key in persisted) {
      delete persisted[key]
      try {
        storage.setItem(TEAM_DIRECTORY_CACHE_STORAGE_KEY, JSON.stringify(persisted))
      } catch {
        // Ignore storage errors.
      }
    }
  }

  clear(): void {
    this.memory.clear()
  }

  private readAllFromStorage(
    storage?: StorageLike | null
  ): Record<string, CachedTeamDirectoryEntry> {
    if (!storage) {
      return {}
    }
    try {
      const raw = storage.getItem(TEAM_DIRECTORY_CACHE_STORAGE_KEY)
      if (!raw) {
        return {}
      }
      const parsed: unknown = JSON.parse(raw)
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return {}
      }
      const valid: Record<string, CachedTeamDirectoryEntry> = {}
      for (const [key, value] of Object.entries(parsed)) {
        if (isValidCachedEntry(value)) {
          valid[key] = value
        }
      }
      return valid
    } catch {
      return {}
    }
  }

  private trimMemory(): void {
    if (this.memory.size <= TEAM_DIRECTORY_CACHE_MAX_ENTRIES) {
      return
    }
    const ordered = [...this.memory.entries()].sort((a, b) => a[1].cachedAt - b[1].cachedAt)
    while (ordered.length > TEAM_DIRECTORY_CACHE_MAX_ENTRIES) {
      const oldest = ordered.shift()
      if (oldest) {
        this.memory.delete(oldest[0])
      }
    }
  }

  private trimRecordMap(
    records: Record<string, CachedTeamDirectoryEntry>
  ): Record<string, CachedTeamDirectoryEntry> {
    const entries = Object.entries(records)
    if (entries.length <= TEAM_DIRECTORY_CACHE_MAX_ENTRIES) {
      return records
    }
    entries.sort((a, b) => b[1].cachedAt - a[1].cachedAt)
    return Object.fromEntries(entries.slice(0, TEAM_DIRECTORY_CACHE_MAX_ENTRIES))
  }
}

export const teamDirectorySwrCache = new TeamDirectorySwrCache()
