import type {
  ProjectMaterialRequest,
  ProjectMaterialSnapshot
} from '../../shared/workbench/project-material'
import type {
  ProjectIssueResult,
  ProjectIssuesRequest
} from '../../shared/workbench/project-issues'
import type { DirectReviewDelivery } from '../../shared/workbench/review-delivery'
import type {
  TeamDirectory,
  TeamDirectoryProject,
  TeamDirectoryWriteResult,
  TeamHostSyncResult
} from '../../shared/team-directory'
import type {
  TeamGroupSpaceListResult,
  TeamGroupSpaceResolveResult
} from '../../shared/team-group-discovery'

import type { ProjectServiceRequest, PublishedProject } from '../../shared/workbench/team-project'

export type PreloadedTeamDirectory = {
  groupId: string
  spaceId: string
  directory: TeamDirectory
  currentMemberId: string | null
}

export type TeamCollaborationApi = {
  projectMaterial: (input: ProjectMaterialRequest) => Promise<ProjectMaterialSnapshot | null>
  projectIssues: (input: ProjectIssuesRequest) => Promise<ProjectIssueResult[]>
  project: (input: ProjectServiceRequest) => Promise<PublishedProject>
  sendReview: (args: DirectReviewDelivery) => Promise<{ accepted: boolean; error?: string }>
  resolveMemberName: (memberId: string) => Promise<string | undefined>
  readDirectory: (args: {
    groupId: string
    spaceId: string
    memberSessionId?: string
    switching?: boolean
    refresh?: boolean
    skipMembersRefresh?: boolean
    preview?: boolean
    resolveName?: boolean
  }) => Promise<{
    directory: TeamDirectory
    fileId: string | null
    currentMemberId: string | null
    environmentIdsByMember?: Record<string, string[]>
    groupName?: string
  }>
  syncHosts: (args: {
    groupId: string
    spaceId: string
    refresh?: boolean
    automatic?: boolean
    additionalTeams?: { groupId: string; spaceId: string }[]
    missingNameGroupIds?: string[]
    preloadedDirectories?: PreloadedTeamDirectory[]
  }) => Promise<TeamHostSyncResult>
  writeDirectory: (
    directory: TeamDirectory,
    baseFileId: string | null,
    baseDirectory: TeamDirectory,
    memberId: string,
    requiredProjects?: readonly TeamDirectoryProject[]
  ) => Promise<TeamDirectoryWriteResult>
  listGroupSpaces: () => Promise<TeamGroupSpaceListResult>
  resolveGroupSpace: (args: { spaceId: string }) => Promise<TeamGroupSpaceResolveResult>
}
