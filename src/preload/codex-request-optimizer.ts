import { ipcRenderer } from 'electron'
import type { CodexRequestOptimizerApi } from '../shared/workbench/codex-request-optimizer'

export const codexRequestOptimizerApi: CodexRequestOptimizerApi = {
  read: () => ipcRenderer.invoke('workbench:codex-optimizer:read'),
  apply: (patch) => ipcRenderer.invoke('workbench:codex-optimizer:apply', patch)
}
