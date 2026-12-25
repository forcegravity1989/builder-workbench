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
  findTeamDirectoryFileViaSearch,
  getOneboxFileInfo
} from '../reporting/welink-onebox-metadata'
import {
  downloadTeamDirectoryFile,
  findTeamDirectoryFileByListing,
  hasTeamFile,
  mergeTeamMembers,
  resolveTeamFolder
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
  invalidateCurrentMemberCache,
  queryCurrentMemberId,
  queryGroupMembers,
  resolveCurrentTeamMemberId,
  withMemberProfiles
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

const directorySnapshots = new Map<string, { at: number; result: TeamDirectoryReadResult }>()
const directoryInFlight = new Map<string, Promise<TeamDirectoryReadResult>>()
let snapshotEpoch = 0

function toReadResult(entry: PersistedTeamEntry): TeamDirectoryReadResult {
  return {
    directory: entry.directory,
    fileId: entry.fileId,
    currentMemberId: entry.currentMemberId
  }
}

type ReadTeamDirectoryArgs = {
  route?: WelinkRoute
  resolveRoute?: () => Promise<WelinkRoute>
  groupId: string
  spaceId: string
  userDataPath?: string
  /** Bypass dedupe and snapshot: an explicit bind/switch needs a real read. */
  fresh?: boolean
  /** An explicit refresh must validate against OneBox and refresh members. */
  refresh?: boolean
  /** On post-write readback confirmation, reuse fresh cached members to avoid extra CLI bursts. */
  skipMembersRefresh?: boolean
  signal?: AbortSignal
}

export async function readTeamDirectory(
  args: ReadTeamDirectoryArgs
): Promise<TeamDirectoryReadResult> {
  const key = `${args.groupId}|${args.spaceId}`
  const persisted = args.fresh
    ? null
    : await readCachedTeamEntry(args.userDataPath, args.groupId, args.spaceId)

  if (args.fresh) {
    invalidateCurrentMemberCache()
    directorySnapshots.clear()
    directoryInFlight.clear()
    snapshotEpoch += 1
  } else if (args.refresh) {
    invalidateTeamDirectorySnapshot(args.spaceId)
  } else {
    const now = Date.now()
    const snapshot = directorySnapshots.get(key)
    if (snapshot && now - snapshot.at < DIRECTORY_FRESH_TTL_MS) {
      return snapshot.result
    }
    if (persisted && persisted.currentMemberId) {
      const age = now - persisted.syncedAt
      const cachedResult = toReadResult(persisted)
      if (age < DIRECTORY_FRESH_TTL_MS) {
        directorySnapshots.set(key, { at: persisted.syncedAt, result: cachedResult })
        return cachedResult
      }
      if (age < DIRECTORY_STALE_TTL_MS || isWelinkRateLimitCooldownActive(now)) {
        if (!isWelinkRateLimitCooldownActive(now) && !directoryInFlight.has(key)) {
          void startSingleFlightRead(args, persisted).catch(() => undefined)
        }
        return cachedResult
      }
    }
    const running = directoryInFlight.get(key)
    if (running) {
      return running
    }
  }

  return startSingleFlightRead(args, persisted)
}

function startSingleFlightRead(
  args: ReadTeamDirectoryArgs,
  persisted: PersistedTeamEntry | null
): Promise<TeamDirectoryReadResult> {
  const key = `${args.groupId}|${args.spaceId}`
  const epochAtStart = snapshotEpoch
  const pending = readTeamDirectoryTraced(args, persisted, epochAtStart)
    .then((result) => {
      // Also seed the in-memory snapshot after fresh bind/switch reads so an immediate
      // post-bind syncTeamHosts() hits the fresh snapshot instead of firing a second CLI burst (#1296).
      if (epochAtStart === snapshotEpoch) {
        directorySnapshots.set(key, { at: Date.now(), result })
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
  if (!args.fresh) {
    directoryInFlight.set(key, pending)
    const clear = (): void => {
      if (directoryInFlight.get(key) === pending) {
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
  for (const cache of [directorySnapshots, directoryInFlight]) {
    for (const key of cache.keys()) {
      if (key.endsWith(`|${spaceId}`)) {
        cache.delete(key)
      }
    }
  }
  if (userDataPath) {
    void invalidateCachedTeamSpace(userDataPath, spaceId)
  }
}

function readTeamDirectoryTraced(
  args: ReadTeamDirectoryArgs,
  persisted: PersistedTeamEntry | null,
  epochAtStart: number
): Promise<TeamDirectoryReadResult> {
  return withSpan('workbench.team.readDirectory', async (span) => {
    span.setAttribute('groupId', args.groupId)
    span.setAttribute('spaceId', args.spaceId)
    try {
      const route = args.route ?? (await args.resolveRoute?.()) ?? {}
      return await performReadTeamDirectory({ ...args, route }, persisted, epochAtStart)
    } catch (error) {
      failTeamSpan(span, error)
      throw error
    }
  })
}

async function performReadTeamDirectory(
  args: ReadTeamDirectoryArgs & { route: WelinkRoute },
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
    (!args.refresh || args.skipMembersRefresh === true) &&
    persisted !== null &&
    persisted.members.length > 0 &&
    now - persisted.membersSyncedAt < MEMBERS_CACHE_TTL_MS

  try {
    const rawMemberIdPromise = queryCurrentMemberId(args.route)
    const membersPromise = canReuseMembers
      ? Promise.resolve(persisted.members)
      : queryGroupMembers(args.route, args.groupId, { signal: childController.signal }).then(
          (rows) =>
            withMemberProfiles(args.route, rows, {
              userDataPath: args.userDataPath,
              signal: childController.signal,
              forceRefresh: args.refresh === true
            })
        )
    const savedPromise = readSavedDirectory(
      args.route,
      args.groupId,
      args.spaceId,
      persisted,
      childController.signal
    )

    // Cancel sibling branches immediately if either remote branch fails, preventing zombie CLI calls.
    const abortOnFailure = <T>(promise: Promise<T>): Promise<T> =>
      promise.catch((error: unknown) => {
        childController.abort()
        throw error
      })

    const [members, rawMemberId, saved] = await Promise.all([
      abortOnFailure(membersPromise),
      rawMemberIdPromise,
      abortOnFailure(savedPromise)
    ])

    const currentMemberId = await resolveCurrentTeamMemberId(args.route, members, rawMemberId, {
      signal: childController.signal
    })
    const syncedAt = Date.now()
    const membersSyncedAt = canReuseMembers ? persisted.membersSyncedAt : syncedAt

    const directory: TeamDirectory = saved
      ? { ...saved.directory, hosts: mergeTeamMembers(members, saved.directory.hosts) }
      : {
          schema_version: 1,
          team_group_id: args.groupId,
          team_space_id: args.spaceId,
          identity_source: 'welink-cli',
          hosts: members,
          projects: []
        }

    const result: TeamDirectoryReadResult = {
      directory,
      fileId: saved?.fileId ?? null,
      currentMemberId
    }

    if (args.userDataPath && epochAtStart === snapshotEpoch) {
      await writeCachedTeamEntry(args.userDataPath, args.groupId, args.spaceId, {
        directory,
        fileId: saved?.fileId ?? null,
        bwFolderId: saved?.bwFolderId ?? persisted?.bwFolderId ?? null,
        fileMd5: saved?.fileMd5 ?? null,
        currentMemberId,
        syncedAt,
        membersSyncedAt,
        members
      }).catch(() => undefined)
    }
    return result
  } finally {
    args.signal?.removeEventListener('abort', onParentAbort)
  }
}

const TEAM_FILE_CACHE_TTL_MS = 30 * 60_000
const teamFileCache = new Map<
  string,
  { fileId: string; bwFolderId: string | null; expiresAt: number }
>()

type SavedDirectoryResult = {
  directory: TeamDirectory
  fileId: string
  bwFolderId: string | null
  fileMd5: string | null
}

async function readSavedDirectory(
  route: WelinkRoute,
  groupId: string,
  spaceId: string,
  persisted: PersistedTeamEntry | null,
  signal?: AbortSignal
): Promise<SavedDirectoryResult | null> {
  const epochAtStart = snapshotEpoch
  const cached = teamFileCache.get(spaceId)
  const knownFileId =
    (cached && cached.expiresAt > Date.now() ? cached.fileId : null) ?? persisted?.fileId ?? null
  const knownFolderId =
    (cached && cached.expiresAt > Date.now() ? cached.bwFolderId : null) ??
    persisted?.bwFolderId ??
    null

  if (knownFileId) {
    try {
      const info = await getOneboxFileInfo(route, spaceId, knownFileId, { signal })
      if (info.md5 && persisted?.fileMd5 && info.md5 === persisted.fileMd5) {
        return {
          directory: persisted.directory,
          fileId: info.id,
          bwFolderId: info.parent ?? knownFolderId,
          fileMd5: info.md5
        }
      }
      const downloaded = await downloadTeamDirectoryFile(route, groupId, spaceId, info.id, signal)
      if (epochAtStart === snapshotEpoch) {
        teamFileCache.set(spaceId, {
          fileId: info.id,
          bwFolderId: info.parent ?? knownFolderId,
          expiresAt: Date.now() + TEAM_FILE_CACHE_TTL_MS
        })
      }
      return {
        ...downloaded,
        bwFolderId: info.parent ?? knownFolderId,
        fileMd5: info.md5 ?? downloaded.fileMd5
      }
    } catch (error) {
      if (signal?.aborted) {
        throw error
      }
      if (epochAtStart === snapshotEpoch) {
        teamFileCache.delete(spaceId)
      }
    }
  }

  let searched: { id: string; md5: string | null; folderId: string | null } | null = null
  try {
    searched = await findTeamDirectoryFileViaSearch(route, spaceId, { signal })
  } catch (error) {
    if (
      signal?.aborted ||
      !(error instanceof WelinkReportError && error.category === 'cli-incompatible')
    ) {
      throw error
    }
    const listed = await findTeamDirectoryFileByListing(route, spaceId, signal)
    searched = listed ? { id: listed.id, md5: null, folderId: listed.folderId } : null
  }

  if (!searched) {
    if (epochAtStart === snapshotEpoch) {
      teamFileCache.delete(spaceId)
    }
    return null
  }
  if (epochAtStart === snapshotEpoch) {
    teamFileCache.set(spaceId, {
      fileId: searched.id,
      bwFolderId: searched.folderId,
      expiresAt: Date.now() + TEAM_FILE_CACHE_TTL_MS
    })
  }
  if (searched.md5 && persisted?.fileMd5 && searched.md5 === persisted.fileMd5) {
    return {
      directory: persisted.directory,
      fileId: searched.id,
      bwFolderId: searched.folderId ?? knownFolderId,
      fileMd5: searched.md5
    }
  }
  const saved = await downloadTeamDirectoryFile(route, groupId, spaceId, searched.id, signal)
  return {
    ...saved,
    bwFolderId: searched.folderId ?? knownFolderId,
    fileMd5: searched.md5 ?? saved.fileMd5
  }
}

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
    if (currentMemberId) {
      directorySnapshots.set(key, {
        at: now,
        result: { directory: args.directory, fileId, currentMemberId }
      })
      if (args.userDataPath) {
        await writeCachedTeamEntry(args.userDataPath, args.directory.team_group_id, spaceId, {
          directory: args.directory,
          fileId,
          bwFolderId: folderId,
          fileMd5: writtenMd5,
          currentMemberId,
          syncedAt: now,
          membersSyncedAt: existing?.membersSyncedAt ?? now,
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
}
