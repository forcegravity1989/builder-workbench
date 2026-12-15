import { ipcRenderer } from 'electron'
import type { ModelConnectionApi } from '../../shared/workbench/agent-model-connection'

export const agentModelConnectionApi = {
  list: () => ipcRenderer.invoke('workbench:agent-model-connection:list'),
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
