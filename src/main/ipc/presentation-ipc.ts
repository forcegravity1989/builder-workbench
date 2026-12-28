import { app, ipcMain } from 'electron'
import type { IpcHandleRegistrar } from './lazy-ipc-handle-group'
import {
  PRESENTATION_CHECK_OFFICE_CHANNEL,
  PRESENTATION_CLEAR_CACHE_CHANNEL,
  PRESENTATION_CONVERT_PDF_CHANNEL,
  type PresentationCacheClearResult,
  type PresentationOfficeStatus,
  type PresentationPdfConvertResult
} from '../../shared/presentation/presentation-types'
import { createOfficePdfConverter } from '../presentation/office-pdf-converter'
import { isTrustedBrowserRenderer } from './browser/browser-renderer-trust'

const converter = createOfficePdfConverter({
  cacheRootDir: () => app.getPath('userData')
})

export function registerPresentationHandlers(ipc: IpcHandleRegistrar = ipcMain): void {
  ipc.handle(
    PRESENTATION_CHECK_OFFICE_CHANNEL,
    async (event): Promise<PresentationOfficeStatus> => {
      if (!isTrustedBrowserRenderer(event.sender)) {
        throw new Error('Untrusted presentation IPC request')
      }
      return converter.checkOfficeAvailable()
    }
  )

  ipc.handle(
    PRESENTATION_CONVERT_PDF_CHANNEL,
    async (event, filePath: unknown): Promise<PresentationPdfConvertResult> => {
      if (!isTrustedBrowserRenderer(event.sender)) {
        throw new Error('Untrusted presentation IPC request')
      }
      if (typeof filePath !== 'string' || !filePath.trim()) {
        return {
          ok: false,
          code: 'invalid_path',
          reason: '演示文稿路径为空。'
        }
      }
      return converter.convertPresentationToPdf(filePath.trim())
    }
  )

  ipc.handle(
    PRESENTATION_CLEAR_CACHE_CHANNEL,
    async (event): Promise<PresentationCacheClearResult> => {
      if (!isTrustedBrowserRenderer(event.sender)) {
        throw new Error('Untrusted presentation IPC request')
      }
      return converter.clearPresentationCache()
    }
  )
}
