import { createHash } from 'node:crypto'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { downloadOneboxFile, listFolder, type WelinkRoute } from '../reporting/welink-onebox-client'
import type { TeamDirectory, TeamDirectoryMember } from '../../../shared/team-directory'

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function hasTeamFolder(found: { folders: { name: string }[] }): boolean {
  return found.folders.some((folder) => folder.name === 'BW')
}

export function hasTeamFile(found: { files: { name: string }[] }): boolean {
  return found.files.some((file) => file.name === 'team.json')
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
): Promise<{ directory: TeamDirectory; fileId: string; fileMd5: string; raw: string }> {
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
      raw,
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

function hasResolvedMemberName(member: TeamDirectoryMember): boolean {
  const name = member.name?.trim()
  return Boolean(name && name.toLowerCase() !== member.member_id.toLowerCase())
}

export function backfillRosterDisplayProfiles(
  roster: TeamDirectoryMember[],
  sources: readonly (readonly TeamDirectoryMember[])[]
): { members: TeamDirectoryMember[]; allNamed: boolean } {
  const known = new Map<string, { name?: string; avatar?: string }>()
  for (const list of sources) {
    for (const entry of list) {
      const key = entry.member_id.toLowerCase()
      const previous = known.get(key)
      known.set(key, {
        name: hasResolvedMemberName(entry) ? entry.name : previous?.name,
        avatar: entry.avatar?.trim() || previous?.avatar
      })
    }
  }
  const members = roster.map((member) => {
    const fallback = known.get(member.member_id.toLowerCase())
    return {
      ...member,
      ...(!hasResolvedMemberName(member) && fallback?.name ? { name: fallback.name } : {}),
      ...(!member.avatar && fallback?.avatar ? { avatar: fallback.avatar } : {})
    }
  })
  return { members, allNamed: members.every(hasResolvedMemberName) }
}
