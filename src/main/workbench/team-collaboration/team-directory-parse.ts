import { createHash } from 'node:crypto'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  createFolder,
  downloadOneboxFile,
  listFolder,
  WelinkReportError,
  type WelinkRoute
} from '../reporting/welink-onebox-client'
import {
  findTeamDirectoryFileViaSearch,
  getOneboxFileInfo
} from '../reporting/welink-onebox-metadata'
import type { PersistedTeamEntry } from './team-directory-cache'
import type { TeamDirectory, TeamDirectoryMember } from '../../../shared/team-directory'

export type TeamFileCacheEntry = {
  fileId: string
  bwFolderId: string | null
  expiresAt: number
}

export type SavedDirectoryResult = {
  directory: TeamDirectory
  fileId: string
  bwFolderId: string | null
  fileMd5: string | null
}

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function hasTeamFolder(found: { folders: { name: string }[] }): boolean {
  return found.folders.some((folder) => folder.name === 'BW')
}

export function hasTeamFile(found: { files: { name: string }[] }): boolean {
  return found.files.some((file) => file.name === 'team.json')
}

export async function resolveTeamFolder(
  route: WelinkRoute,
  spaceId: string,
  signal?: AbortSignal
): Promise<string> {
  const listing = await listFolder(route, spaceId, '0', hasTeamFolder, { signal })
  const existing = listing.folders.find((folder) => folder.name === 'BW')
  return existing?.id ?? createFolder(route, spaceId, '0', 'BW')
}

export async function findTeamDirectoryFileByListing(
  route: WelinkRoute,
  spaceId: string,
  signal?: AbortSignal
): Promise<{ id: string; name: string; folderId: string } | null> {
  const root = await listFolder(route, spaceId, '0', hasTeamFolder, { signal })
  const folder = root.folders.find((entry) => entry.name === 'BW')
  if (!folder) {
    return null
  }
  const found = (await listFolder(route, spaceId, folder.id, hasTeamFile, { signal })).files.find(
    (entry) => entry.name === 'team.json'
  )
  return found ? { ...found, folderId: folder.id } : null
}

export async function downloadTeamDirectoryFile(
  route: WelinkRoute,
  groupId: string,
  spaceId: string,
  fileId: string,
  signal?: AbortSignal
): Promise<{ directory: TeamDirectory; fileId: string; fileMd5: string }> {
  const root = await mkdtemp(join(tmpdir(), 'bw-team-directory-'))
  try {
    await downloadOneboxFile(route, spaceId, fileId, root, { signal })
    const files = await readdir(root)
    const file = files.includes('team.json')
      ? 'team.json'
      : files.find((name) => name.endsWith('.json'))
    if (!file) {
      throw new Error('team.json download did not produce a JSON file')
    }
    const raw = await readFile(join(root, file), 'utf8')
    return {
      directory: parseTeamDirectoryText(raw, groupId, spaceId),
      fileId,
      fileMd5: createHash('md5').update(raw, 'utf8').digest('hex')
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

export function parseTeamDirectoryText(
  text: string,
  groupId: string,
  spaceId: string
): TeamDirectory {
  const parsed: unknown = JSON.parse(text)
  if (!isObjectRecord(parsed)) {
    throw new Error('The team directory payload must be a JSON object.')
  }
  if (
    (typeof parsed.team_group_id === 'string' &&
      parsed.team_group_id &&
      parsed.team_group_id !== groupId) ||
    (typeof parsed.team_space_id === 'string' &&
      parsed.team_space_id &&
      parsed.team_space_id !== spaceId)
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
    if (!isObjectRecord(candidate)) {
      return []
    }
    if (typeof candidate.member_id !== 'string' || candidate.member_id.length === 0) {
      return []
    }
    return [
      {
        member_id: candidate.member_id,
        ...(typeof candidate.name === 'string' ? { name: candidate.name } : {}),
        ...(typeof candidate.avatar === 'string' ? { avatar: candidate.avatar } : {}),
        ...(typeof candidate.member_type === 'string'
          ? { member_type: candidate.member_type }
          : {}),
        ...(typeof candidate.host_id === 'string' ? { host_id: candidate.host_id } : {}),
        identity_source: 'welink-cli' as const,
        ...(typeof candidate.orca_endpoint === 'string'
          ? { orca_endpoint: candidate.orca_endpoint }
          : {})
      }
    ]
  })
}

function normalizeProjects(value: unknown): TeamDirectory['projects'] {
  if (!Array.isArray(value)) {
    return []
  }
  return value.flatMap((candidate) => {
    if (!isObjectRecord(candidate) || typeof candidate.repo_id !== 'string') {
      return []
    }
    const source = isObjectRecord(candidate.source) ? candidate.source : null
    return [
      {
        repo_id: candidate.repo_id,
        ...(source &&
        typeof source.member_id === 'string' &&
        typeof source.local_repo_id === 'string'
          ? { source: { member_id: source.member_id, local_repo_id: source.local_repo_id } }
          : {}),
        ...(typeof candidate.name === 'string' ? { name: candidate.name } : {}),
        ...(typeof candidate.repository === 'string' ? { repository: candidate.repository } : {})
      }
    ]
  })
}

export function mergeTeamMembers(
  current: TeamDirectoryMember[],
  saved: TeamDirectoryMember[]
): TeamDirectoryMember[] {
  const savedById = new Map(saved.map((member) => [member.member_id, member]))
  return current.map((member) => ({ ...savedById.get(member.member_id), ...member }))
}

export function hasResolvedMemberName(member: { member_id: string; name?: string }): boolean {
  const trimmed = member.name?.trim()
  return Boolean(trimmed && trimmed.toLowerCase() !== member.member_id.toLowerCase())
}

export function hasAllMemberNames(
  members: readonly { member_id: string; name?: string }[]
): boolean {
  return members.every(hasResolvedMemberName)
}

export function backfillRosterDisplayProfiles(
  roster: TeamDirectoryMember[],
  sources: readonly (readonly TeamDirectoryMember[])[]
): { roster: TeamDirectoryMember[]; allNamed: boolean } {
  const known = new Map<string, { name?: string; avatar?: string }>()
  for (const list of sources) {
    for (const entry of list) {
      const key = entry.member_id.toLowerCase()
      const prev = known.get(key)
      known.set(key, {
        name: hasResolvedMemberName(entry) ? entry.name : prev?.name,
        avatar: entry.avatar?.trim() ? entry.avatar : prev?.avatar
      })
    }
  }
  const enriched = roster.map((member) => {
    if (hasResolvedMemberName(member)) {
      return member
    }
    const fallback = known.get(member.member_id.toLowerCase())
    return fallback
      ? {
          ...member,
          ...(fallback.name ? { name: fallback.name } : {}),
          ...(fallback.avatar && !member.avatar ? { avatar: fallback.avatar } : {})
        }
      : member
  })
  return {
    roster: enriched,
    allNamed: hasAllMemberNames(enriched)
  }
}

export async function readSavedTeamDirectory(args: {
  route: WelinkRoute
  groupId: string
  spaceId: string
  persisted: PersistedTeamEntry | null
  fileCache: Map<string, TeamFileCacheEntry>
  cacheTtlMs: number
  isCurrentEpoch: () => boolean
  signal?: AbortSignal
}): Promise<SavedDirectoryResult | null> {
  const { route, groupId, spaceId, persisted, fileCache, cacheTtlMs, isCurrentEpoch, signal } = args
  const cached = fileCache.get(spaceId)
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
      if (isCurrentEpoch()) {
        fileCache.set(spaceId, {
          fileId: info.id,
          bwFolderId: info.parent ?? knownFolderId,
          expiresAt: Date.now() + cacheTtlMs
        })
      }
      return {
        ...downloaded,
        bwFolderId: info.parent ?? knownFolderId,
        fileMd5: info.md5 ?? downloaded.fileMd5
      }
    } catch (error) {
      // Only a missing/replaced file or an unsupported metadata command can be
      // fixed by searching OneBox; preserve authentication and 429 errors.
      if (
        signal?.aborted ||
        !(error instanceof WelinkReportError) ||
        (error.category !== 'cli-incompatible' &&
          !/This file does not exist|NoSuchKey|文件不存在/i.test(error.detail))
      ) {
        throw error
      }
      if (isCurrentEpoch()) {
        fileCache.delete(spaceId)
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
    if (isCurrentEpoch()) {
      fileCache.delete(spaceId)
    }
    return null
  }
  if (isCurrentEpoch()) {
    fileCache.set(spaceId, {
      fileId: searched.id,
      bwFolderId: searched.folderId,
      expiresAt: Date.now() + cacheTtlMs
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
