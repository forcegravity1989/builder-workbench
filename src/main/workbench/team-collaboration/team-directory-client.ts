import { createHash } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { withSpan, type ActiveSpan } from '../../observability/tracer'
import { isWelinkRateLimitCooldownActive } from '../reporting/welink-cli-pacing'
import {
  listFolder,
  removeReportFile,
  WelinkReportError,
  type WelinkRoute,
  uploadOneboxFile
} from '../reporting/welink-onebox-client'
import {
  backfillRosterDisplayProfiles,
  hasAllMemberNames,
  hasTeamFile,
  mergeTeamMembers,
  readSavedTeamDirectory,
  resolveTeamFolder,
  type TeamFileCacheEntry
} from './team-directory-parse'
import {
  DIRECTORY_FRESH_TTL_MS,
  DIRECTORY_STALE_TTL_MS,
  findCachedBwFolderId,
  invalidateCachedTeamSpace,
  MEMBERS_CACHE_TTL_MS,
  readCachedTeamEntry,
  writeCachedTeamEntry,
  type PersistedTeamEntry
} from './team-directory-cache'
import {
  _resetTeamMembershipClientForTests,
  invalidateCurrentMemberCache,
  startTeamMembershipRead
} from './team-membership-client'
import type { TeamDirectory } from '../../../shared/team-directory'
export type { TeamDirectory } from '../../../shared/team-directory'

export type TeamDirectoryReadResult = {
  directory: TeamDirectory
  fileId: string | null
  currentMemberId: string | null
}

/** Team-link failures must be readable from the trace bundle like workbench.reporting.* (#870). */
function failTeamSpan(span: ActiveSpan, error: unknown): void {
  span.setAttribute('status', 'failed')
  if (error instanceof WelinkReportError) {
    span.setAttribute('errorCode', error.category)
    span.fail(error.detail)
    return
  }
  span.setAttribute('errorCode', 'unexpected')
}

type InFlightDirectoryRead = {
  promise: Promise<TeamDirectoryReadResult>
  controller: AbortController
  background: boolean
  forHostRefresh: boolean
}

const directorySnapshots = new Map<
  string,
  { at: number; result: TeamDirectoryReadResult; profilesHydrated: boolean }
>()
const directoryInFlight = new Map<string, InFlightDirectoryRead>()
let snapshotEpoch = 0

function abortBackgroundInFlight(spaceId?: string): void {
  for (const [key, entry] of directoryInFlight) {
    if (!spaceId || key.endsWith(`|${spaceId}`)) {
      if (entry.background) {
        entry.controller.abort()
      }
      directoryInFlight.delete(key)
    }
  }
}

function toReadResult(entry: PersistedTeamEntry): TeamDirectoryReadResult {
  return {
    directory: entry.directory,
    fileId: entry.fileId,
    currentMemberId: entry.currentMemberId
  }
}

type TeamDirectoryReadArgs = {
  route?: WelinkRoute
  resolveRoute?: () => Promise<WelinkRoute>
  groupId: string
  spaceId: string
  userDataPath?: string
  /** Bypass dedupe and snapshot: an explicit bind/switch needs a real read. */
  fresh?: boolean
  /** An explicit refresh must validate against OneBox and refresh members. */
  refresh?: boolean
  /** Refresh the roster and file, without forcing display-profile network reads. */
  forHostRefresh?: boolean
  /** On post-write readback confirmation, reuse fresh cached members to avoid extra CLI bursts. */
  skipMembersRefresh?: boolean
  signal?: AbortSignal
}

export async function readTeamDirectory(
  args: TeamDirectoryReadArgs
): Promise<TeamDirectoryReadResult> {
  const key = `${args.groupId}|${args.spaceId}`
  const persisted = args.fresh
    ? null
    : await readCachedTeamEntry(args.userDataPath, args.groupId, args.spaceId)

  if (args.fresh) {
    invalidateCurrentMemberCache()
    directorySnapshots.clear()
    abortBackgroundInFlight()
    snapshotEpoch += 1
  } else if (args.refresh) {
    invalidateTeamDirectorySnapshot(args.spaceId)
  } else {
    const now = Date.now()
    const snapshot = directorySnapshots.get(key)
    if (
      snapshot &&
      (Boolean(args.forHostRefresh) || snapshot.profilesHydrated) &&
      now - snapshot.at < DIRECTORY_FRESH_TTL_MS
    ) {
      return snapshot.result
    }
    if (persisted && persisted.currentMemberId) {
      const age = now - persisted.syncedAt
      const cachedResult = toReadResult(persisted)
      const profilesHydrated = Boolean(args.forHostRefresh) || persisted.membersSyncedAt > 0
      if (profilesHydrated && age < DIRECTORY_FRESH_TTL_MS) {
        directorySnapshots.set(key, {
          at: persisted.syncedAt,
          result: cachedResult,
          profilesHydrated: persisted.membersSyncedAt > 0
        })
        return cachedResult
      }
      if (
        (profilesHydrated && age < DIRECTORY_STALE_TTL_MS) ||
        isWelinkRateLimitCooldownActive(now)
      ) {
        if (!isWelinkRateLimitCooldownActive(now) && !directoryInFlight.has(key)) {
          void startSingleFlightRead(args, persisted, true).catch(() => undefined)
        }
        return cachedResult
      }
    }
    const running = directoryInFlight.get(key)
    if (running) {
      if (!running.forHostRefresh || args.forHostRefresh) {
        return running.promise
      }
      await running.promise.catch(() => undefined)
      return readTeamDirectory(args)
    }
  }

  return startSingleFlightRead(args, persisted, false)
}

function startSingleFlightRead(
  args: TeamDirectoryReadArgs,
  persisted: PersistedTeamEntry | null,
  background: boolean
): Promise<TeamDirectoryReadResult> {
  const key = `${args.groupId}|${args.spaceId}`
  const epochAtStart = snapshotEpoch
  const controller = new AbortController()
  const onCallerAbort = (): void => controller.abort()
  if (args.signal?.aborted) {
    controller.abort()
  } else {
    args.signal?.addEventListener('abort', onCallerAbort, { once: true })
  }
  const pending = readTeamDirectoryTraced(
    { ...args, signal: controller.signal },
    persisted,
    epochAtStart
  )
    .then((result) => {
      // Also seed the in-memory snapshot after fresh bind/switch reads so an immediate
      // post-bind syncTeamHosts() hits the fresh snapshot instead of firing a second CLI burst (#1296).
      // When `forHostRefresh` leaves any member unnamed, mark profiles unhydrated so an ordinary
      // directory read within 10 minutes still hydrates missing display profiles.
      if (epochAtStart === snapshotEpoch) {
        const profilesHydrated = !args.forHostRefresh || hasAllMemberNames(result.directory.hosts)
        directorySnapshots.set(key, { at: Date.now(), result, profilesHydrated })
      }
      return result
    })
    .catch((error: unknown) => {
      if (
        !args.fresh &&
        !args.refresh &&
        persisted &&
        error instanceof WelinkReportError &&
        error.category === 'rate-limit'
      ) {
        return toReadResult(persisted)
      }
      throw error
    })
    .finally(() => {
      args.signal?.removeEventListener('abort', onCallerAbort)
    })
  if (!args.fresh) {
    const entry: InFlightDirectoryRead = {
      promise: pending,
      controller,
      background,
      forHostRefresh: Boolean(args.forHostRefresh)
    }
    directoryInFlight.set(key, entry)
    const clear = (): void => {
      if (directoryInFlight.get(key) === entry) {
        directoryInFlight.delete(key)
      }
    }
    pending.then(clear, clear)
  }
  return pending
}

/** Drop any cached read so the next one after a save reflects it. */
export function invalidateTeamDirectorySnapshot(spaceId: string, userDataPath?: string): void {
  snapshotEpoch += 1
  teamFileCache.delete(spaceId)
  for (const key of directorySnapshots.keys()) {
    if (key.endsWith(`|${spaceId}`)) {
      directorySnapshots.delete(key)
    }
  }
  abortBackgroundInFlight(spaceId)
  if (userDataPath) {
    void invalidateCachedTeamSpace(userDataPath, spaceId)
  }
}

function readTeamDirectoryTraced(
  args: TeamDirectoryReadArgs,
  persisted: PersistedTeamEntry | null,
  epochAtStart: number
): Promise<TeamDirectoryReadResult> {
  return withSpan('workbench.team.readDirectory', async (span) => {
    span.setAttribute('groupId', args.groupId)
    span.setAttribute('spaceId', args.spaceId)
    try {
      const route =
        args.route ??
        (args.resolveRoute
          ? await withSpan('workbench.team.resolveRoute', () => args.resolveRoute!())
          : undefined) ??
        {}
      return await performReadTeamDirectory({ ...args, route }, persisted, epochAtStart)
    } catch (error) {
      failTeamSpan(span, error)
      throw error
    }
  })
}

async function performReadTeamDirectory(
  args: TeamDirectoryReadArgs & { route: WelinkRoute },
  persisted: PersistedTeamEntry | null,
  epochAtStart: number
): Promise<TeamDirectoryReadResult> {
  const now = Date.now()
  const childController = new AbortController()
  const onParentAbort = (): void => childController.abort()
  if (args.signal?.aborted) {
    childController.abort()
  } else {
    args.signal?.addEventListener('abort', onParentAbort, { once: true })
  }

  const canReuseMembers =
    !args.fresh &&
    (!args.refresh || Boolean(args.skipMembersRefresh)) &&
    persisted !== null &&
    persisted.members.length > 0 &&
    persisted.membersSyncedAt > 0 &&
    now - persisted.membersSyncedAt < MEMBERS_CACHE_TTL_MS

  try {
    const { members, currentMemberId } = startTeamMembershipRead(args.route, args.groupId, {
      cachedRoster: canReuseMembers ? persisted.members : undefined,
      userDataPath: args.userDataPath,
      forceProfiles: Boolean(args.refresh) && !args.forHostRefresh,
      cachedProfilesOnly: Boolean(args.forHostRefresh),
      signal: childController.signal
    })
    const savedPromise = readSavedTeamDirectory({
      route: args.route,
      groupId: args.groupId,
      spaceId: args.spaceId,
      persisted,
      fileCache: teamFileCache,
      cacheTtlMs: TEAM_FILE_CACHE_TTL_MS,
      isCurrentEpoch: () => epochAtStart === snapshotEpoch,
      signal: childController.signal
    })

    // Cancel sibling branches immediately if either remote branch fails, preventing zombie CLI calls.
    const abortOnFailure = <T>(promise: Promise<T>): Promise<T> =>
      promise.catch((error: unknown) => {
        childController.abort()
        throw error
      })

    const [rawRoster, memberId, saved] = await Promise.all([
      abortOnFailure(members),
      abortOnFailure(currentMemberId),
      abortOnFailure(savedPromise)
    ])

    const { roster, allNamed } = backfillRosterDisplayProfiles(rawRoster, [
      persisted?.members ?? [],
      saved?.directory.hosts ?? []
    ])
    const syncedAt = Date.now()
    const profilesHydrated = !args.forHostRefresh || allNamed
    const membersSyncedAt = !profilesHydrated
      ? 0
      : canReuseMembers
        ? persisted.membersSyncedAt
        : args.forHostRefresh
          ? persisted?.membersSyncedAt || syncedAt
          : syncedAt

    const directory: TeamDirectory = saved
      ? { ...saved.directory, hosts: mergeTeamMembers(roster, saved.directory.hosts) }
      : {
          schema_version: 1,
          team_group_id: args.groupId,
          team_space_id: args.spaceId,
          identity_source: 'welink-cli',
          hosts: roster,
          projects: []
        }

    const result: TeamDirectoryReadResult = {
      directory,
      fileId: saved?.fileId ?? null,
      currentMemberId: memberId
    }

    if (args.userDataPath && epochAtStart === snapshotEpoch) {
      await writeCachedTeamEntry(args.userDataPath, args.groupId, args.spaceId, {
        directory,
        fileId: saved?.fileId ?? null,
        bwFolderId: saved?.bwFolderId ?? persisted?.bwFolderId ?? null,
        fileMd5: saved?.fileMd5 ?? null,
        currentMemberId: memberId,
        syncedAt,
        membersSyncedAt,
        members: roster
      }).catch(() => undefined)
    }
    return result
  } finally {
    args.signal?.removeEventListener('abort', onParentAbort)
  }
}

const TEAM_FILE_CACHE_TTL_MS = 30 * 60_000
const teamFileCache = new Map<string, TeamFileCacheEntry>()

const pendingDirectoryWrites = new Map<string, Promise<{ fileId: string }>>()

export function writeTeamDirectory(args: {
  route: WelinkRoute
  directory: TeamDirectory
  userDataPath?: string
  /** The team.json the draft was read from; `null` means no file existed. Omit to skip the check. */
  baseFileId?: string | null
}): Promise<{ fileId: string }> {
  const spaceId = args.directory.team_space_id
  const previous = pendingDirectoryWrites.get(spaceId)
  const write = Promise.resolve(previous)
    .catch(() => undefined)
    .then(() =>
      withSpan('workbench.team.writeDirectory', async (span) => {
        span.setAttribute('spaceId', args.directory.team_space_id)
        try {
          return await performWriteTeamDirectory(args)
        } catch (error) {
          failTeamSpan(span, error)
          throw error
        }
      })
    )
  pendingDirectoryWrites.set(spaceId, write)
  const clear = () => {
    if (pendingDirectoryWrites.get(spaceId) === write) {
      pendingDirectoryWrites.delete(spaceId)
    }
  }
  void write.then(clear, clear)
  return write
}

async function performWriteTeamDirectory(args: {
  route: WelinkRoute
  directory: TeamDirectory
  userDataPath?: string
  baseFileId?: string | null
}): Promise<{ fileId: string }> {
  const spaceId = args.directory.team_space_id
  const root = await mkdtemp(join(tmpdir(), 'bw-team-directory-write-'))
  const path = join(root, 'team.json')
  try {
    const serialized = `${JSON.stringify(args.directory, null, 2)}\n`
    const writtenMd5 = createHash('md5').update(serialized, 'utf8').digest('hex')
    await writeFile(path, serialized, 'utf8')

    // Reuse cached BW folder ID and list it once, avoiding double root folder-list calls.
    let folderId =
      teamFileCache.get(spaceId)?.bwFolderId ??
      (await findCachedBwFolderId(args.userDataPath, spaceId))
    let previous: { id: string; name: string } | null = null
    if (folderId) {
      try {
        const listing = await listFolder(args.route, spaceId, folderId, hasTeamFile)
        previous = listing.files.find((entry) => entry.name === 'team.json') ?? null
      } catch {
        folderId = null
      }
    }
    if (!folderId) {
      folderId = await resolveTeamFolder(args.route, spaceId)
      const listing = await listFolder(args.route, spaceId, folderId, hasTeamFile)
      previous = listing.files.find((entry) => entry.name === 'team.json') ?? null
    }

    if (args.baseFileId !== undefined && (previous?.id ?? null) !== args.baseFileId) {
      invalidateTeamDirectorySnapshot(spaceId, args.userDataPath)
      throw new Error(
        '团队目录刚被其他成员更新，你的修改没有保存。请关闭并重新打开团队设置，核对最新内容后再操作。'
      )
    }
    const fileId = await uploadOneboxFile(args.route, spaceId, folderId, path)
    try {
      if (previous && previous.id !== fileId) {
        await removeReportFile(args.route, spaceId, previous.id)
      }
    } finally {
      invalidateTeamDirectorySnapshot(spaceId)
    }
    teamFileCache.set(spaceId, {
      fileId,
      bwFolderId: folderId,
      expiresAt: Date.now() + TEAM_FILE_CACHE_TTL_MS
    })
    const existing = await readCachedTeamEntry(
      args.userDataPath,
      args.directory.team_group_id,
      spaceId
    )
    const now = Date.now()
    const key = `${args.directory.team_group_id}|${spaceId}`
    const currentMemberId = existing?.currentMemberId ?? null
    const profilesHydrated =
      (existing?.membersSyncedAt ?? 0) > 0 || hasAllMemberNames(args.directory.hosts)
    if (currentMemberId) {
      directorySnapshots.set(key, {
        at: now,
        result: { directory: args.directory, fileId, currentMemberId },
        profilesHydrated
      })
      if (args.userDataPath) {
        await writeCachedTeamEntry(args.userDataPath, args.directory.team_group_id, spaceId, {
          directory: args.directory,
          fileId,
          bwFolderId: folderId,
          fileMd5: writtenMd5,
          currentMemberId,
          syncedAt: now,
          membersSyncedAt: profilesHydrated ? existing?.membersSyncedAt || now : 0,
          members: existing?.members ?? args.directory.hosts
        }).catch(() => undefined)
      }
    } else if (args.userDataPath) {
      await invalidateCachedTeamSpace(args.userDataPath, spaceId).catch(() => undefined)
    }
    return { fileId }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

export function _resetTeamDirectoryClientForTests(): void {
  snapshotEpoch += 1
  directorySnapshots.clear()
  directoryInFlight.clear()
  teamFileCache.clear()
  _resetTeamMembershipClientForTests()
}
