import type { TeamDirectory } from '../workbench/team-collaboration/team-directory-client'

export const NUMERIC_ID = /^\d{1,32}$/
const TEXT_ID = /^.{1,256}$/u

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function requireNumericId(value: unknown, name: string): string {
  if (typeof value !== 'string' || !NUMERIC_ID.test(value)) {
    throw new Error(`${name} must be a numeric WeLink ID.`)
  }
  return value
}

export function requireText(value: unknown, name: string, maxLength = 4096): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > maxLength) {
    throw new Error(`${name} must be a non-empty string.`)
  }
  return value
}

export function requireTeamDirectory(value: unknown): TeamDirectory {
  if (!isObjectRecord(value)) {
    throw new Error('directory must be an object.')
  }
  const teamGroupId = requireNumericId(value.team_group_id, 'team_group_id')
  const teamSpaceId = requireNumericId(value.team_space_id, 'team_space_id')
  if (value.schema_version !== 1 || value.identity_source !== 'welink-cli') {
    throw new Error('directory has an unsupported schema.')
  }
  if (!Array.isArray(value.hosts) || !Array.isArray(value.projects)) {
    throw new Error('directory hosts and projects must be arrays.')
  }
  const hosts = value.hosts.map((host, index) => {
    if (
      !isObjectRecord(host) ||
      typeof host.member_id !== 'string' ||
      !TEXT_ID.test(host.member_id)
    ) {
      throw new Error(`hosts[${index}].member_id is invalid.`)
    }
    return {
      member_id: host.member_id,
      ...(host.name ? { name: requireText(host.name, `hosts[${index}].name`, 256) } : {}),
      ...(host.avatar ? { avatar: requireText(host.avatar, `hosts[${index}].avatar`) } : {}),
      ...(host.member_type
        ? { member_type: requireText(host.member_type, `hosts[${index}].member_type`, 128) }
        : {}),
      ...(host.host_id
        ? { host_id: requireText(host.host_id, `hosts[${index}].host_id`, 256) }
        : {}),
      identity_source: 'welink-cli' as const,
      ...(host.orca_endpoint
        ? { orca_endpoint: requireText(host.orca_endpoint, `hosts[${index}].orca_endpoint`) }
        : {})
    }
  })
  const projects = value.projects.map((project, index) => {
    if (!isObjectRecord(project)) {
      throw new Error(`projects[${index}] is invalid.`)
    }
    const source = isObjectRecord(project.source) ? project.source : null
    return {
      repo_id: requireText(project.repo_id, `projects[${index}].repo_id`, 512),
      ...(source
        ? {
            source: {
              member_id: requireText(source.member_id, `projects[${index}].source.member_id`, 256),
              local_repo_id: requireText(
                source.local_repo_id,
                `projects[${index}].source.local_repo_id`,
                256
              )
            }
          }
        : {}),
      ...(project.name ? { name: requireText(project.name, `projects[${index}].name`, 256) } : {}),
      ...(project.repository
        ? { repository: requireText(project.repository, `projects[${index}].repository`, 512) }
        : {})
    }
  })
  return {
    schema_version: 1,
    team_group_id: teamGroupId,
    team_space_id: teamSpaceId,
    identity_source: 'welink-cli',
    hosts,
    projects
  }
}

export function requireTeamDirectoryWrite(
  directory: unknown,
  baseFileId: unknown,
  baseDirectory: unknown,
  memberId: unknown,
  requiredProjects?: Readonly<TeamDirectory['projects']>
) {
  return {
    directory: requireTeamDirectory(directory),
    baseDirectory: requireTeamDirectory(baseDirectory),
    memberId: requireText(memberId, 'memberId', 256),
    requiredProjects,
    baseFileId: typeof baseFileId === 'string' ? baseFileId : null
  }
}

export function readPreloadedTeamDirectories(entries: unknown) {
  const byKey = new Map<
    string,
    { directory: TeamDirectory; fileId: null; currentMemberId: string | null }
  >()
  for (const entry of Array.isArray(entries) ? entries : []) {
    if (!isObjectRecord(entry)) {
      continue
    }
    const groupId = requireNumericId(entry.groupId, 'groupId')
    const spaceId = requireNumericId(entry.spaceId, 'spaceId')
    const directory = requireTeamDirectory(entry.directory)
    if (directory.team_group_id !== groupId || directory.team_space_id !== spaceId) {
      continue
    }
    const currentMemberId =
      typeof entry.currentMemberId === 'string' ? entry.currentMemberId.trim() : ''
    byKey.set(`${groupId}|${spaceId}`, {
      directory,
      fileId: null,
      currentMemberId: currentMemberId || null
    })
  }
  return byKey
}
