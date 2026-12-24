import { ipcRenderer } from 'electron'
import type { ModelConnectionApi } from '../../shared/workbench/agent-model-connection'

export const agentModelConnectionApi = {
  list: (scope) => ipcRenderer.invoke('workbench:agent-model-connection:list', scope),
  retryProviderKey: (id) =>
    ipcRenderer.invoke('workbench:agent-model-connection:retry-provider-key', id),
  onProviderKeysChanged: (listener) => {
    const channel = 'workbench:agent-model-connection:provider-keys-changed'
    const handler = (_event: Electron.IpcRendererEvent, id: string | null): void => listener(id)
    ipcRenderer.on(channel, handler)
    return () => {
      ipcRenderer.removeListener(channel, handler)
    }
  },
  axodendronOpenWeb: () =>
    ipcRenderer.invoke('workbench:agent-model-connection:axodendron-open-web'),
  axodendronStatus: () => ipcRenderer.invoke('workbench:agent-model-connection:axodendron-status'),
  axodendronRefresh: () =>
    ipcRenderer.invoke('workbench:agent-model-connection:axodendron-refresh'),
  axodendronAutoStart: () =>
    ipcRenderer.invoke('workbench:agent-model-connection:axodendron-auto-start'),
  onAxodendronStatusChanged: (listener) => {
    const channel = 'workbench:agent-model-connection:axodendron-status-changed'
    const handler = (
      _event: Electron.IpcRendererEvent,
      status: Parameters<typeof listener>[0]
    ): void => listener(status)
    ipcRenderer.on(channel, handler)
    return () => {
      ipcRenderer.removeListener(channel, handler)
    }
  },
  axodendronSignIn: () => ipcRenderer.invoke('workbench:agent-model-connection:axodendron-sign-in'),
  axodendronCancelSignIn: () =>
    ipcRenderer.invoke('workbench:agent-model-connection:axodendron-cancel-sign-in'),
  axodendronSignOut: () =>
    ipcRenderer.invoke('workbench:agent-model-connection:axodendron-sign-out'),
  internalAccountLinkStatus: () =>
    ipcRenderer.invoke('workbench:agent-model-connection:internal-account-link-status'),
  internalAccountIdentityConflict: () =>
    ipcRenderer.invoke('workbench:agent-model-connection:internal-account-identity-conflict'),
  startInternalAccountLink: () =>
    ipcRenderer.invoke('workbench:agent-model-connection:internal-account-link-start'),
  cancelInternalAccountLink: () =>
    ipcRenderer.invoke('workbench:agent-model-connection:internal-account-link-cancel'),
  onInternalAccountLinkChanged: (listener) => {
    const channel = 'workbench:agent-model-connection:internal-account-link-changed'
    const handler = (_event: Electron.IpcRendererEvent, status: Parameters<typeof listener>[0]) =>
      listener(status)
    ipcRenderer.on(channel, handler)
    return () => {
      ipcRenderer.removeListener(channel, handler)
    }
  },
  addBuiltIn: (id) => ipcRenderer.invoke('workbench:agent-model-connection:add-built-in', id),
  saveBuiltIn: (input) =>
    ipcRenderer.invoke('workbench:agent-model-connection:save-built-in', input),
  readProviderKey: (input) =>
    ipcRenderer.invoke('workbench:agent-model-connection:read-provider-key', input),
  save: (input) => ipcRenderer.invoke('workbench:agent-model-connection:save', input),
  scanProviderImports: (refresh) =>
    ipcRenderer.invoke('workbench:agent-model-connection:scan-provider-imports', refresh),
  previewProviderImport: (source) =>
    ipcRenderer.invoke('workbench:agent-model-connection:preview-provider-import', source),
  commitProviderImport: (input) =>
    ipcRenderer.invoke('workbench:agent-model-connection:commit-provider-import', input),
  removeProvider: (input) =>
    ipcRenderer.invoke('workbench:agent-model-connection:remove-provider', input),
  startProviderTest: () =>
    ipcRenderer.invoke('workbench:agent-model-connection:start-provider-test'),
  stopProviderTest: (id) =>
    ipcRenderer.invoke('workbench:agent-model-connection:stop-provider-test', id),
  probe: (input) => ipcRenderer.invoke('workbench:agent-model-connection:probe', input),
  inspect: (agent, refresh) =>
    ipcRenderer.invoke('workbench:agent-model-connection:inspect', { agent, refresh }),
  preview: (input) => ipcRenderer.invoke('workbench:agent-model-connection:preview', input),
  review: (input) => ipcRenderer.invoke('workbench:agent-model-connection:review', input),
  commit: (input) => ipcRenderer.invoke('workbench:agent-model-connection:commit', input)
} satisfies ModelConnectionApi
