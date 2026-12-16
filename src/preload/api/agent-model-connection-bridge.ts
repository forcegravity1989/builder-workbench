import { ipcRenderer } from 'electron'
import type { ModelConnectionApi } from '../../shared/workbench/agent-model-connection'

export const agentModelConnectionApi = {
  list: () => ipcRenderer.invoke('workbench:agent-model-connection:list'),
  jianmuOpenWeb: () => ipcRenderer.invoke('workbench:agent-model-connection:jianmu-open-web'),
  jianmuStatus: () => ipcRenderer.invoke('workbench:agent-model-connection:jianmu-status'),
  jianmuSignIn: () => ipcRenderer.invoke('workbench:agent-model-connection:jianmu-sign-in'),
  jianmuCancelSignIn: () =>
    ipcRenderer.invoke('workbench:agent-model-connection:jianmu-cancel-sign-in'),
  jianmuSignOut: () => ipcRenderer.invoke('workbench:agent-model-connection:jianmu-sign-out'),
  addBuiltIn: (id) => ipcRenderer.invoke('workbench:agent-model-connection:add-built-in', id),
  saveBuiltIn: (input) =>
    ipcRenderer.invoke('workbench:agent-model-connection:save-built-in', input),
  readProviderKey: (input) =>
    ipcRenderer.invoke('workbench:agent-model-connection:read-provider-key', input),
  save: (input) => ipcRenderer.invoke('workbench:agent-model-connection:save', input),
  removeProvider: (input) =>
    ipcRenderer.invoke('workbench:agent-model-connection:remove-provider', input),
  probe: (input) => ipcRenderer.invoke('workbench:agent-model-connection:probe', input),
  inspect: (agent) => ipcRenderer.invoke('workbench:agent-model-connection:inspect', agent),
  preview: (input) => ipcRenderer.invoke('workbench:agent-model-connection:preview', input),
  commit: (input) => ipcRenderer.invoke('workbench:agent-model-connection:commit', input)
} satisfies ModelConnectionApi
