import { ipcRenderer } from 'electron'
import type { WelinkBindProjectArgs } from '../../shared/workbench/welink-project-bot'
import type { PreloadApi } from '../api-types'

export const welinkProjectBotApi = {
  qr: (action, id) => ipcRenderer.invoke('welinkProjectBot:qr', action, id),
  setCredentials: (args: { botId: string; ak: string; sk?: string }) =>
    ipcRenderer.invoke('welinkProjectBot:setCredentials', args),
  credentials: (args: { botId: string }) =>
    ipcRenderer.invoke('welinkProjectBot:credentials', args),
  bindProject: (args: WelinkBindProjectArgs) =>
    ipcRenderer.invoke('welinkProjectBot:bindProject', args),
  readBinding: (args: { botId: string }) =>
    ipcRenderer.invoke('welinkProjectBot:readBinding', args),
  status: (args: { botId: string }) => ipcRenderer.invoke('welinkProjectBot:status', args),
  allStatuses: () => ipcRenderer.invoke('welinkProjectBot:status'),
  groupParallel: (args: { botId: string }) =>
    ipcRenderer.invoke('welinkProjectBot:groupParallel', args),
  setGroupParallel: (args: { botId: string; parallel: boolean | 'smart' }) =>
    ipcRenderer.invoke('welinkProjectBot:setGroupParallel', args)
} satisfies PreloadApi['welinkProjectBot']
