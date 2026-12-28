import { ipcRenderer } from 'electron'
import type { AntigravityRequestOptimizerApi } from '../shared/workbench/antigravity-request-optimizer'

export const antigravityRequestOptimizerApi: AntigravityRequestOptimizerApi = {
  read: () => ipcRenderer.invoke('workbench:antigravity-optimizer:read'),
  apply: (patch) => ipcRenderer.invoke('workbench:antigravity-optimizer:apply', patch),
  diagnostics: () => ipcRenderer.invoke('workbench:antigravity-optimizer:diagnostics'),
  clearDiagnostics: () => ipcRenderer.invoke('workbench:antigravity-optimizer:clear-diagnostics')
}
