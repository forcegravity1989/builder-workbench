import { saveDirectory, type DirectoryWrite } from './team-directory-write'
import { withSpan, type ActiveSpan } from '../../observability/tracer'
import { isWelinkRateLimitCooldownActive } from '../reporting/welink-cli-pacing'
import { WelinkReportError, type WelinkRoute } from '../reporting/welink-onebox-client'
import {
  findTeamDirectoryFileViaSearch,
  getOneboxFileInfo
} from '../reporting/welink-onebox-metadata'
import {
  backfillRosterDisplayProfiles,
  downloadTeamDirectoryFile,
  findTeamDirectoryFileByListing,
  mergeTeamMembers
} from './team-directory-parse'
import {
  type TeamDirectoryReadResult,
  directorySnapshots,
  snapshotKey,
  toReadResult,
  DIRECTORY_FRESH_TTL_MS,
  DIRECTORY_STALE_TTL_MS,
  invalidateCachedTeamSpace,
  readCachedTeamEntry,
  writeCachedTeamEntry,
  type PersistedTeamEntry
} from './team-directory-cache'
import {
  currentAccount,
  checkedRoster,
  refreshHostRoster,
  selectRoster,
  resetMemberSessionsForTests
} from './team-member-session'
import { _resetTeamMembershipClientForTests, withMemberProfiles } from './team-membership-client'
import {
  TEAM_DIRECTORY_MEMBER_NOT_MATCHED,
  type TeamDirectory
} from '../../../shared/team-directory'
export type { TeamDirectoryReadResult } from './team-directory-cache'
export type { TeamDirectory } from '../../../shared/team-directory'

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

const selectingGroups = new Map<
  string,
  { session?: string; pending: Promise<TeamDirectoryReadResult> }
>()
const directoryInFlight = new Map<
  string,
  { pending: Promise<TeamDirectoryReadResult>; hostRefresh: boolean; background?: AbortController }
>()
// A refresh in one group must not discard another group's verified membership.
const spaceEpochs = new Map<string, symbol>()

type ReadTeamDirectoryArgs = {
  route?: WelinkRoute
  resolveRoute?: () => Promise<WelinkRoute>
  groupId: string
  spaceId: string
  userDataPath?: string
  fresh?: boolean
  skipMembersRefresh?: boolean
  memberSessionId?: string
  refresh?: boolean
  forHostRefresh?: boolean
  signal?: AbortSignal
}
type ResolvedRead = ReadTeamDirectoryArgs & { route: WelinkRoute; account: string; key: string }

export async function readTeamDirectory(
  input: ReadTeamDirectoryArgs
): Promise<TeamDirectoryReadResult> {
  const route =
    input.route ??
    (input.resolveRoute && (await withSpan('workbench.team.resolveRoute', input.resolveRoute))) ??
    {}
  const account = await currentAccount(route)
  const key = snapshotKey(input.userDataPath, route, account, input.groupId, input.spaceId)
  const args = {
    ...input,
    route,
    account,
    key,
    ...(input.skipMembersRefresh ? { fresh: false, memberSessionId: undefined } : {})
  }
  const selecting = args.fresh || args.memberSessionId
  const hostRefresh = args.refresh && args.forHostRefresh && !selecting
  const persisted = await readCachedTeamEntry(args.userDataPath, args.groupId, args.spaceId)
  const active = selectingGroups.get(key)
  if (active && (!selecting || (args.memberSessionId && active.session === args.memberSessionId))) {
    return active.pending
  }
  const running = directoryInFlight.get(key)
  if (hostRefresh && running?.hostRefresh) {
    return running.pending
  }
  if (!selecting && (!hostRefresh || persisted?.currentMemberId)) {
    checkedRoster(persisted, account)
  }
  if (selecting || args.refresh) {
    invalidateTeamDirectorySnapshot(args.spaceId)
  } else {
    const now = Date.now()
    const snapshot = directorySnapshots.get(key)
    const profilesHydrated = persisted && persisted.membersSyncedAt > 0
    if (profilesHydrated && snapshot && now - snapshot.at < DIRECTORY_FRESH_TTL_MS) {
      return snapshot.result
    }
    if (persisted) {
      const age = now - persisted.syncedAt
      const cachedResult = toReadResult(persisted)
      if (profilesHydrated && age < DIRECTORY_FRESH_TTL_MS) {
        directorySnapshots.set(key, { at: persisted.syncedAt, result: cachedResult })
        return cachedResult
      }
      const coolingDown = isWelinkRateLimitCooldownActive(now)
      if ((profilesHydrated && age < DIRECTORY_STALE_TTL_MS) || coolingDown) {
        if (!coolingDown && !running) {
          void startSingleFlightRead(args, persisted, true).catch(() => undefined)
        }
        return cachedResult
      }
    }
    if (running && !running.hostRefresh) {
      return running.pending
    }
    if (running?.hostRefresh) {
      await running.pending.catch(() => undefined)
      return readTeamDirectory(input)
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
  persisted: PersistedTeamEntry | null,
  background = false
): Promise<TeamDirectoryReadResult> {
  const key = args.key
  const epochAtStart = spaceEpochs.get(args.spaceId)
  const controller = background ? new AbortController() : undefined
  const signal =
    controller && args.signal
      ? AbortSignal.any([controller.signal, args.signal])
      : (controller?.signal ?? args.signal)
  const pending = readTeamDirectoryTraced({ ...args, signal }, persisted, epochAtStart)
    .then((result) => {
      if (epochAtStart === spaceEpochs.get(args.spaceId)) {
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
    const entry = {
      pending,
      hostRefresh: Boolean(args.refresh && args.forHostRefresh),
      background: controller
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
  spaceEpochs.set(spaceId, Symbol())
  teamFileCache.delete(spaceId)
  for (const cache of [directorySnapshots, directoryInFlight, selectingGroups]) {
    for (const key of cache.keys()) {
      if (key.endsWith(`|${spaceId}`)) {
        directoryInFlight.get(key)?.background?.abort()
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
    const hostRefresh = args.refresh && args.forHostRefresh && !args.fresh && !args.memberSessionId
    const checked =
      !args.fresh && !args.memberSessionId && !hostRefresh
        ? checkedRoster(persisted, args.account)
        : undefined
    const sameAccount = (persisted?.accountId ?? persisted?.currentMemberId) === args.account
    const { members, currentMemberId, membersSyncedAt } =
      checked ??
      (hostRefresh
        ? await refreshHostRoster(args, args.account, signal)
        : await selectRoster(args, args.account, signal))
    signal.throwIfAborted()
    // Older snapshots only contain the visible hosts. Download once to recover the full file.
    const cache =
      persisted && !Array.isArray(persisted.remoteHosts)
        ? { ...persisted, fileMd5: null }
        : persisted
    const saved = await readSavedDirectory(args.route, args.groupId, args.spaceId, cache, signal)
    const remoteHosts = saved?.directory.hosts ?? []
    const profiles =
      checked && !checked.membersSyncedAt
        ? await withMemberProfiles(args.route, members, { userDataPath: args.userDataPath, signal })
        : members
    const display = backfillRosterDisplayProfiles(profiles, [
      sameAccount ? (persisted?.members ?? []) : [],
      remoteHosts
    ])
    signal.throwIfAborted()
    const syncedAt = Date.now()
    const directory: TeamDirectory = saved
      ? { ...saved.directory, hosts: mergeTeamMembers(display.members, remoteHosts) }
      : {
          schema_version: 1,
          team_group_id: args.groupId,
          team_space_id: args.spaceId,
          identity_source: 'welink-cli',
          hosts: display.members,
          projects: []
        }

    const result: TeamDirectoryReadResult = {
      directory,
      fileId: saved?.fileId ?? null,
      currentMemberId
    }

    // Host discovery alone does not authorize future settings reads or writes.
    const canPersistRoster = !hostRefresh || (sameAccount && Boolean(persisted?.currentMemberId))
    if (args.userDataPath && canPersistRoster && epochAtStart === spaceEpochs.get(args.spaceId)) {
      await writeCachedTeamEntry(args.userDataPath, args.groupId, args.spaceId, {
        directory,
        fileId: saved?.fileId ?? null,
        bwFolderId: saved?.bwFolderId ?? persisted?.bwFolderId ?? null,
        fileMd5: saved?.fileMd5 ?? null,
        currentMemberId,
        syncedAt,
        accountId: args.account,
        remoteHosts,
        membersSyncedAt: hostRefresh && !display.allNamed ? 0 : membersSyncedAt || syncedAt,
        members: display.members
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
    const pathChanged = new Error('团队目录文件已变化，请重新核对。')
    try {
      const info = await getOneboxFileInfo(route, spaceId, knownFileId, { signal })
      if (
        info.id !== knownFileId ||
        info.name !== 'team.json' ||
        (knownFolderId && info.parent && info.parent !== knownFolderId)
      ) {
        throw pathChanged
      }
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
        fileMd5: downloaded.fileMd5
      }
    } catch (error) {
      if (
        signal?.aborted ||
        (error !== pathChanged &&
          !(
            error instanceof WelinkReportError &&
            (error.category === 'cli-incompatible' ||
              /This file does not exist|NoSuchKey|文件不存在/i.test(error.detail))
          ))
      ) {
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
    fileMd5: saved.fileMd5
  }
}

const pendingDirectoryWrites = new Map<string, ReturnType<typeof saveDirectory>>()

export function writeTeamDirectory(args: DirectoryWrite) {
  const spaceId = args.directory.team_space_id
  const previous = pendingDirectoryWrites.get(spaceId)
  const write = Promise.resolve(previous)
    .catch(() => undefined)
    .then(() =>
      withSpan('workbench.team.writeDirectory', async (span) => {
        span.setAttribute('spaceId', args.directory.team_space_id)
        try {
          return await saveDirectory(args, () => invalidateTeamDirectorySnapshot(spaceId))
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

export function _resetTeamDirectoryClientForTests(): void {
  spaceEpochs.clear()
  directorySnapshots.clear()
  directoryInFlight.clear()
  selectingGroups.clear()
  resetMemberSessionsForTests()
  teamFileCache.clear()
}
