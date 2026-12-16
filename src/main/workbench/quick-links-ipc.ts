import { ipcMain } from 'electron'
import type { IpcHandleRegistrar } from '../ipc/lazy-ipc-handle-group'
import type {
  QuickLinksLoadResult,
  QuickLinksProjectRef,
  QuickLinksSaveRequest
} from '../../shared/workbench/quick-links'
import { loadQuickLinks, saveQuickLinks, QuickLinksStoreError } from './quick-links-store'

export function registerQuickLinksIpcHandlers(ipc: IpcHandleRegistrar = ipcMain): void {
  ipc.handle('quickLinks:load', (_event, rawArgs?: unknown): QuickLinksLoadResult => {
    const project = parseProjectRef(rawArgs)
    if (!project) {
      return { links: [], corrupt: true, error: '常用链接请求缺少项目路径。' }
    }
    return loadQuickLinks(project)
  })

  ipc.handle('quickLinks:save', (_event, rawArgs?: unknown): void => {
    const request = parseSaveRequest(rawArgs)
    if (!request) {
      throw new QuickLinksStoreError('常用链接保存请求无效，未保存。')
    }
    saveQuickLinks(request)
  })
}

function parseProjectRef(value: unknown): QuickLinksProjectRef | null {
  if (!isPlainObject(value)) {
    return null
  }
  const repoPath = typeof value.repoPath === 'string' ? value.repoPath.trim() : ''
  if (!repoPath) {
    return null
  }
  const connectionId =
    typeof value.connectionId === 'string' && value.connectionId.trim()
      ? value.connectionId.trim()
      : null
  return { repoPath, connectionId }
}

function parseSaveRequest(value: unknown): QuickLinksSaveRequest | null {
  const project = parseProjectRef(value)
  if (!project || !isPlainObject(value) || !Array.isArray(value.links)) {
    return null
  }
  // The store re-validates each link against the shared schema before writing.
  return { ...project, links: value.links as QuickLinksSaveRequest['links'] }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
