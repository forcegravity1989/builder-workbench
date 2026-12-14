import { ipcRenderer } from 'electron'
import type { CodexRequestOptimizerApi } from '../shared/workbench/codex-request-optimizer'

export const codexRequestOptimizerApi: CodexRequestOptimizerApi = {
  sharing: (request) => ipcRenderer.invoke('workbench:codex-optimizer:sharing', request),
  diagnostics: (enabled) => ipcRenderer.invoke('workbench:codex-optimizer:diagnostics', enabled),
  read: () => ipcRenderer.invoke('workbench:codex-optimizer:read'),
  apply: (patch) => ipcRenderer.invoke('workbench:codex-optimizer:apply', patch)
}
