import type { WelinkRoute } from '../reporting/welink-onebox-client'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { TeamDirectory, TeamDirectoryMember } from '../../../shared/team-directory'
import { writePluginFileAtomically } from '../../plugins/installation/plugin-atomic-file-write'

export const TEAM_CACHE_FILE_NAME = 'workbench-team-cache.json'
export const TEAM_CACHE_VERSION = 1

/** Within 10 minutes, non-refresh reads return directly from Disk SWR with 0 remote calls. */
export const DIRECTORY_FRESH_TTL_MS = 10 * 60_000
/** Between 10 minutes and 24 hours, return stale snapshot in 0ms and revalidate in background. */
export const DIRECTORY_STALE_TTL_MS = 24 * 60 * 60_000
/** Contact profile TTL only. Group membership is refreshed on entering team settings. */
export const MEMBERS_CACHE_TTL_MS = 6 * 60 * 60_000

const MAX_PERSISTED_TEAMS = 24
const MAX_PERSISTED_PROFILES = 500

export type PersistedTeamEntry = {
  directory: TeamDirectory
  fileId: string | null
  bwFolderId: string | null
  fileMd5: string | null
  currentMemberId: string | null
  syncedAt: number
  accountId?: string
  membersSyncedAt: number
  members: TeamDirectoryMember[]
  // Preserve remote hosts absent from the selected roster without exposing them to host sync.
  remoteHosts?: TeamDirectoryMember[]
}

export type TeamDirectoryReadResult = {
  directory: TeamDirectory
  fileId: string | null
  currentMemberId: string | null
}

export const directorySnapshots = new Map<string, { at: number; result: TeamDirectoryReadResult }>()

export function snapshotKey(
  userDataPath: string | undefined,
  route: WelinkRoute,
  account: string,
  groupId: string,
  spaceId: string
): string {
  return `${JSON.stringify([userDataPath, route.wslDistro, account, groupId])}|${spaceId}`
}

export function toReadResult(entry: PersistedTeamEntry): TeamDirectoryReadResult {
  return {
    directory: entry.directory,
    fileId: entry.fileId,
    currentMemberId: entry.currentMemberId
  }
}

export async function cacheWrittenDirectory(
  userDataPath: string | undefined,
  route: WelinkRoute,
  entry: PersistedTeamEntry
): Promise<void> {
  if (!userDataPath || !entry.currentMemberId) {
    return
  }
  const { team_group_id: groupId, team_space_id: spaceId } = entry.directory
  const key = snapshotKey(
    userDataPath,
    route,
    entry.accountId ?? entry.currentMemberId,
    groupId,
    spaceId
  )
  directorySnapshots.set(key, { at: entry.syncedAt, result: toReadResult(entry) })
  await writeCachedTeamEntry(userDataPath, groupId, spaceId, entry)
}

export type PersistedMemberProfile = {
  name?: string
  avatar?: string
  syncedAt: number
}

type PersistedTeamCacheFile = {
  version: 1
  entries: Record<string, PersistedTeamEntry>
  memberProfiles: Record<string, PersistedMemberProfile>
}

const memoryCaches = new Map<string, PersistedTeamCacheFile>()
const pendingLoads = new Map<string, Promise<PersistedTeamCacheFile>>()
const pendingWrites = new Map<string, Promise<void>>()

export function teamCacheKey(groupId: string, spaceId: string): string {
  return `${groupId}|${spaceId}`
}

function emptyCache(): PersistedTeamCacheFile {
  return { version: TEAM_CACHE_VERSION, entries: {}, memberProfiles: {} }
}

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isValidDirectory(value: unknown): value is TeamDirectory {
  if (!isObjectRecord(value)) {
    return false
  }
  return (
    value.schema_version === 1 &&
    typeof value.team_group_id === 'string' &&
    typeof value.team_space_id === 'string' &&
    Array.isArray(value.hosts) &&
    Array.isArray(value.projects)
  )
}

function isValidPersistedEntry(value: unknown): value is PersistedTeamEntry {
  if (!isObjectRecord(value)) {
    return false
  }
  return (
    isValidDirectory(value.directory) &&
    (value.fileId === null || typeof value.fileId === 'string') &&
    (value.bwFolderId === null || typeof value.bwFolderId === 'string') &&
    (value.fileMd5 === null || typeof value.fileMd5 === 'string') &&
    (value.currentMemberId === null || typeof value.currentMemberId === 'string') &&
    typeof value.syncedAt === 'number' &&
    Number.isFinite(value.syncedAt) &&
    typeof value.membersSyncedAt === 'number' &&
    Number.isFinite(value.membersSyncedAt) &&
    Array.isArray(value.members)
  )
}

async function loadCache(userDataPath: string): Promise<PersistedTeamCacheFile> {
  const existing = memoryCaches.get(userDataPath)
  if (existing) {
    return existing
  }
  const inFlight = pendingLoads.get(userDataPath)
  if (inFlight) {
    return inFlight
  }
  const load = (async (): Promise<PersistedTeamCacheFile> => {
    const cache = emptyCache()
    try {
      const raw = await readFile(join(userDataPath, TEAM_CACHE_FILE_NAME), 'utf8')
      const parsed: unknown = JSON.parse(raw)
      if (isObjectRecord(parsed) && parsed.version === TEAM_CACHE_VERSION) {
        if (isObjectRecord(parsed.entries)) {
          for (const [key, value] of Object.entries(parsed.entries)) {
            if (isValidPersistedEntry(value)) {
              cache.entries[key] = value
            }
          }
        }
        if (isObjectRecord(parsed.memberProfiles)) {
          for (const [account, profile] of Object.entries(parsed.memberProfiles)) {
            if (
              isObjectRecord(profile) &&
              typeof profile.syncedAt === 'number' &&
              Number.isFinite(profile.syncedAt)
            ) {
              cache.memberProfiles[account.toLowerCase()] = {
                ...(typeof profile.name === 'string' ? { name: profile.name } : {}),
                ...(typeof profile.avatar === 'string' ? { avatar: profile.avatar } : {}),
                syncedAt: profile.syncedAt
              }
            }
          }
        }
      }
    } catch {
      // Missing or corrupt cache file starts clean without failing reads.
    }
    memoryCaches.set(userDataPath, cache)
    return cache
  })()
  pendingLoads.set(userDataPath, load)
  void load.finally(() => {
    if (pendingLoads.get(userDataPath) === load) {
      pendingLoads.delete(userDataPath)
    }
  })
  return load
}

function trimCache(cache: PersistedTeamCacheFile): void {
  const entryPairs = Object.entries(cache.entries)
  if (entryPairs.length > MAX_PERSISTED_TEAMS) {
    entryPairs.sort((a, b) => b[1].syncedAt - a[1].syncedAt)
    cache.entries = Object.fromEntries(entryPairs.slice(0, MAX_PERSISTED_TEAMS))
  }
  const profilePairs = Object.entries(cache.memberProfiles)
  if (profilePairs.length > MAX_PERSISTED_PROFILES) {
    profilePairs.sort((a, b) => b[1].syncedAt - a[1].syncedAt)
    cache.memberProfiles = Object.fromEntries(profilePairs.slice(0, MAX_PERSISTED_PROFILES))
  }
}

function persistCache(userDataPath: string, cache: PersistedTeamCacheFile): Promise<void> {
  trimCache(cache)
  const payload = JSON.stringify(cache)
  const target = join(userDataPath, TEAM_CACHE_FILE_NAME)
  const previous = pendingWrites.get(userDataPath) ?? Promise.resolve()
  const write = previous
    .catch(() => undefined)
    .then(() => writePluginFileAtomically(target, payload, { mode: 0o600 }))
    .catch(() => undefined)
  pendingWrites.set(userDataPath, write)
  void write.finally(() => {
    if (pendingWrites.get(userDataPath) === write) {
      pendingWrites.delete(userDataPath)
    }
  })
  return write
}

export async function readCachedTeamEntry(
  userDataPath: string | undefined,
  groupId: string,
  spaceId: string
): Promise<PersistedTeamEntry | null> {
  if (!userDataPath) {
    return null
  }
  const cache = await loadCache(userDataPath)
  return cache.entries[teamCacheKey(groupId, spaceId)] ?? null
}

export async function writeCachedTeamEntry(
  userDataPath: string | undefined,
  groupId: string,
  spaceId: string,
  entry: PersistedTeamEntry
): Promise<void> {
  if (!userDataPath) {
    return
  }
  const cache = await loadCache(userDataPath)
  cache.entries[teamCacheKey(groupId, spaceId)] = entry
  await persistCache(userDataPath, cache)
}

export async function invalidateCachedTeamSpace(
  userDataPath: string | undefined,
  spaceId: string
): Promise<void> {
  if (!userDataPath) {
    return
  }
  const cache = await loadCache(userDataPath)
  let changed = false
  for (const [key, entry] of Object.entries(cache.entries)) {
    if (key.endsWith(`|${spaceId}`)) {
      cache.entries[key] = { ...entry, syncedAt: 0, fileMd5: null }
      changed = true
    }
  }
  if (changed) {
    await persistCache(userDataPath, cache)
  }
}

export async function findCachedBwFolderId(
  userDataPath: string | undefined,
  spaceId: string
): Promise<string | null> {
  if (!userDataPath) {
    return null
  }
  const cache = await loadCache(userDataPath)
  for (const [key, entry] of Object.entries(cache.entries)) {
    if (key.endsWith(`|${spaceId}`) && entry.bwFolderId) {
      return entry.bwFolderId
    }
  }
  return null
}

export async function readCachedMemberProfiles(
  userDataPath: string | undefined
): Promise<Record<string, PersistedMemberProfile>> {
  if (!userDataPath) {
    return {}
  }
  return (await loadCache(userDataPath)).memberProfiles
}

export async function writeCachedMemberProfiles(
  userDataPath: string | undefined,
  updates: ReadonlyMap<string, { name?: string; avatar?: string }>,
  now: number = Date.now()
): Promise<void> {
  if (!userDataPath || updates.size === 0) {
    return
  }
  const cache = await loadCache(userDataPath)
  for (const [account, profile] of updates) {
    cache.memberProfiles[account.toLowerCase()] = { ...profile, syncedAt: now }
  }
  await persistCache(userDataPath, cache)
}

export async function flushTeamCacheWritesForTests(userDataPath?: string): Promise<void> {
  if (userDataPath) {
    await pendingWrites.get(userDataPath)
    return
  }
  await Promise.all(pendingWrites.values())
}

export function _resetTeamCacheMemoryForTests(): void {
  memoryCaches.clear()
  pendingLoads.clear()
  pendingWrites.clear()
}
