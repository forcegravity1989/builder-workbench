import { ipcRenderer } from 'electron'
import type { PreloadApi } from '../api-types'

export const teamCollaborationApi = {
  projectMaterial: (input: Parameters<PreloadApi['teamCollaboration']['projectMaterial']>[0]) =>
    ipcRenderer.invoke('teamCollaboration:projectMaterial', input),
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
  writeDirectory: (...args: Parameters<PreloadApi['teamCollaboration']['writeDirectory']>) =>
    ipcRenderer.invoke('teamCollaboration:writeDirectory', ...args),
  listGroupSpaces: () => ipcRenderer.invoke('teamCollaboration:listGroupSpaces'),
  resolveGroupSpace: (args: { spaceId: string }) =>
    ipcRenderer.invoke('teamCollaboration:resolveGroupSpace', args)
} satisfies PreloadApi['teamCollaboration']
