export type TeamHostGroup = {
  groupId: string
  spaceId: string
  members: { memberId: string; name?: string; registered: boolean; environmentIds: string[] }[]
  failed?: boolean
  revoked?: boolean
}

export type TeamHostSyncResult = {
  added: number
  updated: number
  failed: number
  groups?: TeamHostGroup[]
  failedTeams?: number
  /** User-facing reasons, without gateway diagnostics or identifiers. */
  directoryFailures?: string[]
  cancelled?: true
  failures?: { name: string; reason: 'conflict' | 'preserved' | 'save' }[]
  hostMembers?: { environmentId: string; memberId: string; name?: string }[]
  resolvedNames?: Record<string, string>
}

export const TEAM_DIRECTORY_MEMBER_NOT_MATCHED = 'TEAM_DIRECTORY_MEMBER_NOT_MATCHED'

export type TeamDirectoryMember = {
  member_id: string
  name?: string
  avatar?: string
  member_type?: string
  host_id?: string
  identity_source: 'welink-cli'
  orca_endpoint?: string
}

export type TeamDirectoryProject = {
  repo_id: string
  name?: string
  repository?: string
  source?: { member_id: string; local_repo_id: string }
}

export type TeamDirectory = {
  schema_version: 1
  team_group_id: string
  team_space_id: string
  identity_source: 'welink-cli'
  hosts: TeamDirectoryMember[]
  projects: TeamDirectoryProject[]
}

export type TeamDirectoryWriteResult = {
  fileId: string
  directory: TeamDirectory
}
