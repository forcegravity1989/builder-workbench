import type { TeamDirectory } from '../../shared/team-directory'
import type {
  TeamDirectoryReadIpcResult,
  TeamDirectoryWriteIpcResult,
  TeamHostSyncIpcResult
} from '../../shared/team-collaboration-failure'
import type {
  TeamGroupSpaceListResult,
  TeamGroupSpaceResolveResult
} from '../../shared/team-group-discovery'

export type TeamCollaborationApi = {
  readDirectory: (args: {
    groupId: string
    spaceId: string
    switching?: boolean
    refresh?: boolean
  }) => Promise<TeamDirectoryReadIpcResult>
  syncHosts: (args: {
    groupId: string
    spaceId: string
    refresh?: boolean
  }) => Promise<TeamHostSyncIpcResult>
  writeDirectory: (
    directory: TeamDirectory,
    baseFileId?: string | null
  ) => Promise<TeamDirectoryWriteIpcResult>
  listGroupSpaces: () => Promise<TeamGroupSpaceListResult>
  resolveGroupSpace: (args: { spaceId: string }) => Promise<TeamGroupSpaceResolveResult>
}
