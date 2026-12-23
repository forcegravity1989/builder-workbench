import { ipcRenderer } from 'electron'
import type { PreloadApi } from '../api-types'
import type { TeamDirectory } from '../../shared/team-directory'

export const teamCollaborationApi = {
  projectMaterial: (
    input: Parameters<PreloadApi['teamCollaboration']['projectMaterial']>[0],
    projectId?: string,
    base?: string
  ) => ipcRenderer.invoke('teamCollaboration:projectMaterial', input, projectId, base),
  projectIssues: (input: Parameters<PreloadApi['teamCollaboration']['projectIssues']>[0]) =>
    ipcRenderer.invoke('teamCollaboration:projectIssues', input),
  project: (input: Parameters<PreloadApi['teamCollaboration']['project']>[0]) =>
    ipcRenderer.invoke('teamCollaboration:project', input),
  sendReview: (args: Parameters<PreloadApi['teamCollaboration']['sendReview']>[0]) =>
    ipcRenderer.invoke('teamCollaboration:sendReview', args),
  resolveMemberName: (memberId: string) =>
    ipcRenderer.invoke('teamCollaboration:resolveMemberName', memberId),
  readDirectory: (args: Parameters<PreloadApi['teamCollaboration']['readDirectory']>[0]) =>
    ipcRenderer.invoke('teamCollaboration:readDirectory', args),
  syncHosts: (args: Parameters<PreloadApi['teamCollaboration']['syncHosts']>[0]) =>
    ipcRenderer.invoke('teamCollaboration:syncHosts', args),
  writeDirectory: (directory: TeamDirectory, baseFileId?: string | null) =>
    ipcRenderer.invoke('teamCollaboration:writeDirectory', directory, baseFileId),
  listGroupSpaces: () => ipcRenderer.invoke('teamCollaboration:listGroupSpaces'),
  resolveGroupSpace: (args: { spaceId: string }) =>
    ipcRenderer.invoke('teamCollaboration:resolveGroupSpace', args)
} satisfies PreloadApi['teamCollaboration']
