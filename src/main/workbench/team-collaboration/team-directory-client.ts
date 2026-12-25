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
  readCachedTeamEntry,
  writeCachedTeamEntry,
  type PersistedTeamEntry
} from './team-directory-cache'
import {
  currentAccount,
  checkedRoster,
  prepareRosterWrite,
  selectRoster,
  resetMemberSessionsForTests
} from './team-member-session'
import {
  TEAM_DIRECTORY_MEMBER_NOT_MATCHED,
  type TeamDirectory
} from '../../../shared/team-directory'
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
const selectingGroups = new Map<
  string,
  { session?: string; pending: Promise<TeamDirectoryReadResult> }
>()
const directoryInFlight = new Map<string, Promise<TeamDirectoryReadResult>>()
// A refresh in one group must not discard another group's verified membership.
const spaceEpochs = new Map<string, symbol>()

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
  fresh?: boolean
  memberSessionId?: string
  refresh?: boolean
  signal?: AbortSignal
}
type ResolvedRead = ReadTeamDirectoryArgs & { route: WelinkRoute; account: string; key: string }

export async function readTeamDirectory(
  input: ReadTeamDirectoryArgs
): Promise<TeamDirectoryReadResult> {
  const route = input.route ?? (await input.resolveRoute?.()) ?? {}
  const account = await currentAccount(route)
  const key = `${JSON.stringify([input.userDataPath, route.wslDistro, account, input.groupId])}|${
    input.spaceId
  }`
  const args = { ...input, route, account, key }
  const selecting = args.fresh || args.memberSessionId
  const persisted = await readCachedTeamEntry(args.userDataPath, args.groupId, args.spaceId)
  const active = selectingGroups.get(key)
  if (active && (!selecting || (args.memberSessionId && active.session === args.memberSessionId))) {
    return active.pending
  }
  if (!selecting) {
    checkedRoster(persisted, account)
  }
  if (selecting || args.refresh) {
    invalidateTeamDirectorySnapshot(args.spaceId)
  } else {
    const now = Date.now()
    const snapshot = directorySnapshots.get(key)
    if (snapshot && now - snapshot.at < DIRECTORY_FRESH_TTL_MS) {
      return snapshot.result
    }
    if (persisted) {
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

  const pending = startSingleFlightRead(args, persisted)
  if (selecting) {
    selectingGroups.set(key, { session: args.memberSessionId, pending })
    const clear = (): void => {
      if (selectingGroups.get(key)?.pending === pending) {
        selectingGroups.delete(key)
      }
    }
    pending.then(clear, clear)
  }
  return pending
}

function startSingleFlightRead(
  args: ResolvedRead,
  persisted: PersistedTeamEntry | null
): Promise<TeamDirectoryReadResult> {
  const key = args.key
  const epochAtStart = spaceEpochs.get(args.spaceId)
  const pending = readTeamDirectoryTraced(args, persisted, epochAtStart)
    .then((result) => {
      if (!args.fresh && epochAtStart === spaceEpochs.get(args.spaceId)) {
        directorySnapshots.set(key, { at: Date.now(), result })
      }
      return result
    })
    .catch((error: unknown) => {
      if (
        !args.fresh &&
        !args.memberSessionId &&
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
  spaceEpochs.set(spaceId, Symbol())
  teamFileCache.delete(spaceId)
  for (const cache of [directorySnapshots, directoryInFlight, selectingGroups]) {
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
  args: ResolvedRead,
  persisted: PersistedTeamEntry | null,
  epochAtStart: symbol | undefined
): Promise<TeamDirectoryReadResult> {
  return withSpan('workbench.team.readDirectory', async (span) => {
    span.setAttribute('groupId', args.groupId)
    span.setAttribute('spaceId', args.spaceId)
    try {
      return await performReadTeamDirectory(args, persisted, epochAtStart)
    } catch (error) {
      failTeamSpan(span, error)
      throw error
    }
  })
}

async function performReadTeamDirectory(
  args: ResolvedRead,
  persisted: PersistedTeamEntry | null,
  epochAtStart: symbol | undefined
): Promise<TeamDirectoryReadResult> {
  const child = new AbortController()
  const signal = args.signal ? AbortSignal.any([args.signal, child.signal]) : child.signal
  signal.throwIfAborted()
  try {
    const roster =
      args.memberSessionId || args.fresh
        ? selectRoster(args, args.account, signal)
        : checkedRoster(persisted, args.account)
    const { members, currentMemberId, membersSyncedAt } = await roster
    signal.throwIfAborted()
    // Older snapshots only contain the visible hosts. Download once to recover the full file.
    const cache =
      persisted && !Array.isArray(persisted.remoteHosts)
        ? { ...persisted, fileMd5: null }
        : persisted
    const saved = await readSavedDirectory(args.route, args.groupId, args.spaceId, cache, signal)
    signal.throwIfAborted()
    const syncedAt = Date.now()
    const remoteHosts = saved?.directory.hosts ?? []
    const directory: TeamDirectory = saved
      ? { ...saved.directory, hosts: mergeTeamMembers(members, remoteHosts) }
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

    if (args.userDataPath && epochAtStart === spaceEpochs.get(args.spaceId)) {
      await writeCachedTeamEntry(args.userDataPath, args.groupId, args.spaceId, {
        directory,
        fileId: saved?.fileId ?? null,
        bwFolderId: saved?.bwFolderId ?? persisted?.bwFolderId ?? null,
        fileMd5: saved?.fileMd5 ?? null,
        currentMemberId,
        syncedAt,
        accountId: args.account,
        remoteHosts,
        membersSyncedAt,
        members
      })
    }
    return result
  } catch (error) {
    if (
      error instanceof Error &&
      error.message === TEAM_DIRECTORY_MEMBER_NOT_MATCHED &&
      persisted &&
      args.userDataPath &&
      epochAtStart === spaceEpochs.get(args.spaceId)
    ) {
      invalidateTeamDirectorySnapshot(args.spaceId)
      await writeCachedTeamEntry(args.userDataPath, args.groupId, args.spaceId, {
        ...persisted,
        currentMemberId: null,
        members: [],
        syncedAt: 0
      })
    }
    throw error
  } finally {
    child.abort()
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
  const epochAtStart = spaceEpochs.get(spaceId)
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
          directory: {
            ...persisted.directory,
            hosts: persisted.remoteHosts ?? persisted.directory.hosts
          },
          fileId: info.id,
          bwFolderId: info.parent ?? knownFolderId,
          fileMd5: info.md5
        }
      }
      const downloaded = await downloadTeamDirectoryFile(route, groupId, spaceId, info.id, signal)
      if (epochAtStart === spaceEpochs.get(spaceId)) {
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
      if (epochAtStart === spaceEpochs.get(spaceId)) {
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
    if (epochAtStart === spaceEpochs.get(spaceId)) {
      teamFileCache.delete(spaceId)
    }
    return null
  }
  if (epochAtStart === spaceEpochs.get(spaceId)) {
    teamFileCache.set(spaceId, {
      fileId: searched.id,
      bwFolderId: searched.folderId,
      expiresAt: Date.now() + TEAM_FILE_CACHE_TTL_MS
    })
  }
  if (searched.md5 && persisted?.fileMd5 && searched.md5 === persisted.fileMd5) {
    return {
      directory: {
        ...persisted.directory,
        hosts: persisted.remoteHosts ?? persisted.directory.hosts
      },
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
  const { existing, remoteHosts } = await prepareRosterWrite(args)
  const root = await mkdtemp(join(tmpdir(), 'bw-team-directory-write-'))
  const path = join(root, 'team.json')
  try {
    const serialized = `${JSON.stringify({ ...args.directory, hosts: remoteHosts }, null, 2)}\n`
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
    const now = Date.now()
    if (args.userDataPath && existing?.currentMemberId) {
      await writeCachedTeamEntry(args.userDataPath, args.directory.team_group_id, spaceId, {
        directory: args.directory,
        remoteHosts,
        fileId,
        bwFolderId: folderId,
        fileMd5: writtenMd5,
        currentMemberId: existing.currentMemberId,
        accountId: existing.accountId,
        syncedAt: now,
        membersSyncedAt: existing.membersSyncedAt,
        members: existing.members
      })
    }
    return { fileId }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

export function _resetTeamDirectoryClientForTests(): void {
  spaceEpochs.clear()
  directorySnapshots.clear()
  directoryInFlight.clear()
  selectingGroups.clear()
  resetMemberSessionsForTests()
  teamFileCache.clear()
}
