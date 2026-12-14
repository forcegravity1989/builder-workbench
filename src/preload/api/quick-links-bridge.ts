import { ipcRenderer } from 'electron'
import type { QuickLinksApi } from '../../shared/workbench/quick-links'

export const quickLinksApi = {
  load: (project) => ipcRenderer.invoke('quickLinks:load', project),
  save: (request) => ipcRenderer.invoke('quickLinks:save', request)
} satisfies QuickLinksApi
