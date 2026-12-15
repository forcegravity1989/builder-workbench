import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { withSpan, type ActiveSpan } from '../../observability/tracer'
import {
  createFolder,
  downloadOneboxFile,
  listFolder,
  removeReportFile,
  WelinkReportError,
  type WelinkRoute,
  uploadOneboxFile
} from '../reporting/welink-onebox-client'
import {
  invalidateCurrentMemberCache,
  queryCurrentMemberId,
  queryGroupMembers,
  resolveCurrentTeamMemberId,
  withMemberProfiles
} from './team-membership-client'
import type { TeamDirectory, TeamDirectoryMember } from '../../../shared/team-directory'
export type { TeamDirectory } from '../../../shared/team-directory'

export type TeamDirectoryReadResult = {
  directory: TeamDirectory
  fileId: string | null
  currentMemberId: string | null
}

function parseDirectory(text: string, groupId: string, spaceId: string): TeamDirectory {
  const parsed = JSON.parse(text) as Partial<TeamDirectory>
  if (
    (parsed.team_group_id && parsed.team_group_id !== groupId) ||
    (parsed.team_space_id && parsed.team_space_id !== spaceId)
  ) {
    throw new Error('The team directory does not match the requested group and space.')
  }
  return {
    schema_version: 1,
    team_group_id: groupId,
    team_space_id: spaceId,
    identity_source: 'welink-cli',
    hosts: normalizeMembers(parsed.hosts),
    projects: normalizeProjects(parsed.projects)
  }
}

function normalizeMembers(value: unknown): TeamDirectoryMember[] {
  if (!Array.isArray(value)) {
    return []
  }
  return value.flatMap((candidate) => {
    if (!candidate || typeof candidate !== 'object') {
      return []
    }
    const member = candidate as Record<string, unknown>
    if (typeof member.member_id !== 'string' || member.member_id.length === 0) {
      return []
    }
    return [
      {
        member_id: member.member_id,
        ...(typeof member.name === 'string' ? { name: member.name } : {}),
        ...(typeof member.avatar === 'string' ? { avatar: member.avatar } : {}),
        ...(typeof member.member_type === 'string' ? { member_type: member.member_type } : {}),
        ...(typeof member.host_id === 'string' ? { host_id: member.host_id } : {}),
        identity_source: 'welink-cli' as const,
        ...(typeof member.orca_endpoint === 'string' ? { orca_endpoint: member.orca_endpoint } : {})
      }
    ]
  })
}

function normalizeProjects(value: unknown): TeamDirectory['projects'] {
  if (!Array.isArray(value)) {
    return []
  }
  return value.flatMap((candidate) => {
    if (!candidate || typeof candidate !== 'object') {
      return []
    }
    const project = candidate as Record<string, unknown>
    if (typeof project.repo_id !== 'string') {
      return []
    }
    const source = project.source as Partial<
      NonNullable<TeamDirectory['projects'][number]['source']>
    > | null
    return [
      {
        repo_id: project.repo_id,
        ...(source &&
        typeof source.member_id === 'string' &&
        typeof source.local_repo_id === 'string'
          ? { source: { member_id: source.member_id, local_repo_id: source.local_repo_id } }
          : {}),
        ...(typeof project.name === 'string' ? { name: project.name } : {}),
        ...(typeof project.repository === 'string' ? { repository: project.repository } : {})
      }
    ]
  })
}

async function resolveTeamFolder(route: WelinkRoute, spaceId: string): Promise<string> {
  const listing = await listFolder(route, spaceId, '0', hasTeamFolder)
  const existing = listing.folders.find((folder) => folder.name === 'BW')
  return existing?.id ?? createFolder(route, spaceId, '0', 'BW')
}

function hasTeamFolder(found: { folders: { name: string }[] }): boolean {
  return found.folders.some((folder) => folder.name === 'BW')
}

function hasTeamFile(found: { files: { name: string }[] }): boolean {
  return found.files.some((file) => file.name === 'team.json')
}

async function findTeamDirectoryFile(
  route: WelinkRoute,
  spaceId: string
): Promise<{ id: string; name: string } | null> {
  const root = await listFolder(route, spaceId, '0', hasTeamFolder)
  const folder = root.folders.find((entry) => entry.name === 'BW')
  if (!folder) {
    return null
  }
  return (
    (await listFolder(route, spaceId, folder.id, hasTeamFile)).files.find(
      (entry) => entry.name === 'team.json'
    ) ?? null
  )
}

/** Team-link failures must be readable from the trace bundle like workbench.reporting.* (#870). */
function failTeamSpan(span: ActiveSpan, error: unknown): void {
  span.setAttribute('status', 'failed')
  if (error instanceof WelinkReportError) {
    span.setAttribute('errorCode', error.category)
    span.fail(error.detail)
    return
  }
  // Directory mismatch, concurrent-save and fs failures carry no CLI category; keep the
  // attribute present so trace queries can filter every failed read the same way.
  span.setAttribute('errorCode', 'unexpected')
}

/**
 * One user gesture fans out into several directory reads: the settings dialog
 * reads, the member-avatar hook reads again whenever its reloadKey changes (and
 * the dialog's own open flag is part of that key), and a successful read is
 * followed by syncHosts reading once more. A read is up to six welink-cli calls,
 * so one open/close could burst ~24 of them — that, not server mood, is what
 * tripped OneBox's short-window limiter (#854).
 *
 * So concurrent reads of the same team share one in-flight request, and a
 * just-completed read is reused for a moment. Both apply only to background
 * reads: `fresh` (an explicit bind/switch) always performs a real read, because
 * that path validates the signed-in member against the directory and must not
 * act on a snapshot. The shared result is treated as read-only by its callers;
 * the renderer receives its own copy over IPC.
 */
const DIRECTORY_SNAPSHOT_TTL_MS = 5_000
const directorySnapshots = new Map<string, { at: number; result: TeamDirectoryReadResult }>()
const directoryInFlight = new Map<string, Promise<TeamDirectoryReadResult>>()
/**
 * Bumped by every invalidation. A read takes seconds, so one that started
 * before a save (or before an explicit bind/switch) can finish afterwards and
 * would otherwise republish the data the invalidation just removed — leaving the
 * next five seconds of background reads serving pre-save content, or a
 * `currentMemberId` belonging to the account the switch moved away from.
 */
let snapshotEpoch = 0

export async function readTeamDirectory(args: {
  route: WelinkRoute
  groupId: string
  spaceId: string
  /** Bypass dedupe and snapshot: an explicit bind/switch needs a real read. */
  fresh?: boolean
  /** An explicit refresh must read the current directory file. */
  refresh?: boolean
}): Promise<TeamDirectoryReadResult> {
  const key = `${args.groupId}|${args.spaceId}`
  if (args.fresh) {
    // The membership check below compares against the signed-in identity, so a
    // cached one must not survive an account change made outside BW.
    invalidateCurrentMemberCache()
    directorySnapshots.clear()
    directoryInFlight.clear()
    snapshotEpoch += 1
  } else if (args.refresh) {
    invalidateTeamDirectorySnapshot(args.spaceId)
  } else {
    const snapshot = directorySnapshots.get(key)
    if (snapshot && Date.now() - snapshot.at < DIRECTORY_SNAPSHOT_TTL_MS) {
      return snapshot.result
    }
    const running = directoryInFlight.get(key)
    if (running) {
      return running
    }
  }
  const epochAtStart = snapshotEpoch
  const pending = readTeamDirectoryTraced(args).then((result) => {
    if (!args.fresh && epochAtStart === snapshotEpoch) {
      directorySnapshots.set(key, { at: Date.now(), result })
    }
    return result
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
export function invalidateTeamDirectorySnapshot(spaceId: string): void {
  snapshotEpoch += 1
  teamFileCache.delete(spaceId)
  for (const cache of [directorySnapshots, directoryInFlight]) {
    for (const key of cache.keys()) {
      if (key.endsWith(`|${spaceId}`)) {
        cache.delete(key)
      }
    }
  }
}

function readTeamDirectoryTraced(args: {
  route: WelinkRoute
  groupId: string
  spaceId: string
}): Promise<TeamDirectoryReadResult> {
  return withSpan('workbench.team.readDirectory', async (span) => {
    span.setAttribute('groupId', args.groupId)
    span.setAttribute('spaceId', args.spaceId)
    try {
      return await performReadTeamDirectory(args)
    } catch (error) {
      failTeamSpan(span, error)
      throw error
    }
  })
}

async function performReadTeamDirectory(args: {
  route: WelinkRoute
  groupId: string
  spaceId: string
}): Promise<TeamDirectoryReadResult> {
  const [members, rawMemberId, saved] = await Promise.all([
    queryGroupMembers(args.route, args.groupId).then((rows) =>
      withMemberProfiles(args.route, rows)
    ),
    queryCurrentMemberId(args.route),
    readSavedDirectory(args.route, args.groupId, args.spaceId)
  ])
  const currentMemberId = await resolveCurrentTeamMemberId(args.route, members, rawMemberId)
  if (!saved) {
    return {
      directory: {
        schema_version: 1,
        team_group_id: args.groupId,
        team_space_id: args.spaceId,
        identity_source: 'welink-cli',
        hosts: members,
        projects: []
      },
      fileId: null,
      currentMemberId
    }
  }
  saved.directory.hosts = mergeMembers(members, saved.directory.hosts)
  return { directory: saved.directory, fileId: saved.fileId, currentMemberId }
}

// OneBox throttles back-to-back calls and answers with a multi-second retry wait, so a read that
// already located team.json goes straight to the download for a few minutes.
const TEAM_FILE_CACHE_TTL_MS = 5 * 60_000
const teamFileCache = new Map<string, { fileId: string; expiresAt: number }>()

async function readSavedDirectory(
  route: WelinkRoute,
  groupId: string,
  spaceId: string
): Promise<{ directory: TeamDirectory; fileId: string } | null> {
  const epochAtStart = snapshotEpoch
  const cached = teamFileCache.get(spaceId)
  if (cached && cached.expiresAt > Date.now()) {
    try {
      return await downloadDirectory(route, groupId, spaceId, cached.fileId)
    } catch {
      if (epochAtStart === snapshotEpoch) {
        teamFileCache.delete(spaceId)
      }
    }
  }
  const node = await findTeamDirectoryFile(route, spaceId)
  if (!node) {
    if (epochAtStart === snapshotEpoch) {
      teamFileCache.delete(spaceId)
    }
    return null
  }
  const saved = await downloadDirectory(route, groupId, spaceId, node.id)
  if (epochAtStart === snapshotEpoch) {
    teamFileCache.set(spaceId, { fileId: node.id, expiresAt: Date.now() + TEAM_FILE_CACHE_TTL_MS })
  }
  return saved
}

async function downloadDirectory(
  route: WelinkRoute,
  groupId: string,
  spaceId: string,
  fileId: string
): Promise<{ directory: TeamDirectory; fileId: string }> {
  const node = { id: fileId }
  const root = await mkdtemp(join(tmpdir(), 'bw-team-directory-'))
  try {
    await downloadOneboxFile(route, spaceId, node.id, root)
    const files = await readdir(root)
    const file = files.includes('team.json')
      ? 'team.json'
      : files.find((name) => name.endsWith('.json'))
    if (!file) {
      throw new Error('team.json download did not produce a JSON file')
    }
    return {
      directory: parseDirectory(await readFile(join(root, file), 'utf8'), groupId, spaceId),
      fileId: node.id
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

function mergeMembers(
  current: TeamDirectoryMember[],
  saved: TeamDirectoryMember[]
): TeamDirectoryMember[] {
  const savedById = new Map(saved.map((member) => [member.member_id, member]))
  return current.map((member) => ({ ...savedById.get(member.member_id), ...member }))
}

const pendingDirectoryWrites = new Map<string, Promise<{ fileId: string }>>()

export function writeTeamDirectory(args: {
  route: WelinkRoute
  directory: TeamDirectory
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
  baseFileId?: string | null
}): Promise<{ fileId: string }> {
  const root = await mkdtemp(join(tmpdir(), 'bw-team-directory-write-'))
  const path = join(root, 'team.json')
  try {
    await writeFile(path, `${JSON.stringify(args.directory, null, 2)}\n`, 'utf8')
    const folderId = await resolveTeamFolder(args.route, args.directory.team_space_id)
    const previous = await findTeamDirectoryFile(args.route, args.directory.team_space_id)
    // The cached read can be minutes old; another member's save replaces team.json, and writing the
    // draft over it would silently drop their change.
    if (args.baseFileId !== undefined && (previous?.id ?? null) !== args.baseFileId) {
      invalidateTeamDirectorySnapshot(args.directory.team_space_id)
      throw new Error(
        '团队目录刚被其他成员更新，你的修改没有保存。请关闭并重新打开团队设置，核对最新内容后再操作。'
      )
    }
    const fileId = await uploadOneboxFile(args.route, args.directory.team_space_id, folderId, path)
    try {
      if (previous && previous.id !== fileId) {
        await removeReportFile(args.route, args.directory.team_space_id, previous.id)
      }
    } finally {
      invalidateTeamDirectorySnapshot(args.directory.team_space_id)
    }
    teamFileCache.set(args.directory.team_space_id, {
      fileId,
      expiresAt: Date.now() + TEAM_FILE_CACHE_TTL_MS
    })
    return { fileId }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}
