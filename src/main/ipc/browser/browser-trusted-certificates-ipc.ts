import { BrowserWindow, dialog, ipcMain } from 'electron'
import { readFile, stat } from 'node:fs/promises'
import type { BrowserCertificateProceedResult } from '../../../shared/browser/workspaces/browser-workspace-types'
import type {
  BrowserTrustedCertificateImportResult,
  BrowserTrustedCertificateListItem,
  BrowserTrustedCertificateRevokeResult
} from '../../../shared/browser/certificate-trust/browser-trusted-certificate-types'
import { browserCertificateTrustController } from '../../browser/guest-lifecycle/manager/browser-manager'
import { isTrustedBrowserRenderer } from './browser-renderer-trust'

const MAX_CERTIFICATE_FILE_BYTES = 1024 * 1024

export function registerBrowserTrustedCertificatesHandlers(): void {
  ipcMain.removeHandler('browser:trustCertificatePermanently')
  ipcMain.removeHandler('browser:trustedCertificates:list')
  ipcMain.removeHandler('browser:trustedCertificates:import')
  ipcMain.removeHandler('browser:trustedCertificates:revoke')

  ipcMain.handle(
    'browser:trustCertificatePermanently',
    (
      event,
      args: { browserPageId?: unknown; challengeId?: unknown }
    ): BrowserCertificateProceedResult => {
      if (
        !isTrustedBrowserRenderer(event.sender) ||
        typeof args?.browserPageId !== 'string' ||
        typeof args.challengeId !== 'string'
      ) {
        return { ok: false, reason: 'missing' }
      }
      return browserCertificateTrustController.trustPermanently(
        args.browserPageId,
        args.challengeId
      )
    }
  )

  ipcMain.handle(
    'browser:trustedCertificates:list',
    (event): BrowserTrustedCertificateListItem[] => {
      if (!isTrustedBrowserRenderer(event.sender)) {
        return []
      }
      return browserCertificateTrustController.listTrustedCertificates()
    }
  )

  ipcMain.handle(
    'browser:trustedCertificates:import',
    async (
      event,
      args?: { filePath?: unknown }
    ): Promise<BrowserTrustedCertificateImportResult> => {
      if (!isTrustedBrowserRenderer(event.sender)) {
        return { ok: false, reason: 'unavailable' }
      }
      let targetPath: string | null =
        typeof args?.filePath === 'string' && args.filePath.trim().length > 0
          ? args.filePath.trim()
          : null

      if (!targetPath) {
        const ownerWindow = BrowserWindow.fromWebContents(event.sender)
        const dialogOptions: Electron.OpenDialogOptions = {
          properties: ['openFile'],
          filters: [
            {
              name: 'Certificates',
              extensions: ['pem', 'crt', 'cer']
            }
          ]
        }
        const selection = ownerWindow
          ? await dialog.showOpenDialog(ownerWindow, dialogOptions)
          : await dialog.showOpenDialog(dialogOptions)
        if (selection.canceled || selection.filePaths.length === 0) {
          return { ok: false, canceled: true, reason: 'canceled' }
        }
        targetPath = selection.filePaths[0] ?? null
      }

      if (!targetPath) {
        return { ok: false, canceled: true, reason: 'canceled' }
      }

      try {
        const fileStat = await stat(targetPath)
        if (
          !fileStat.isFile() ||
          fileStat.size === 0 ||
          fileStat.size > MAX_CERTIFICATE_FILE_BYTES
        ) {
          return { ok: false, reason: 'invalid-certificate' }
        }
        const buffer = await readFile(targetPath)
        const imported =
          await browserCertificateTrustController.importTrustedCertificatesFromBuffer(buffer)
        if (!imported) {
          return { ok: false, reason: 'invalid-certificate' }
        }
        return {
          ok: true,
          added: imported.added,
          skippedDuplicates: imported.skippedDuplicates,
          entries: imported.entries
        }
      } catch (error) {
        return {
          ok: false,
          reason: 'read-failed',
          message: error instanceof Error ? error.message : String(error)
        }
      }
    }
  )

  ipcMain.handle(
    'browser:trustedCertificates:revoke',
    async (event, args: { id?: unknown }): Promise<BrowserTrustedCertificateRevokeResult> => {
      if (!isTrustedBrowserRenderer(event.sender) || typeof args?.id !== 'string') {
        return { ok: false, removed: false, entries: [] }
      }
      const result = await browserCertificateTrustController.revokeTrustedCertificate(args.id)
      return {
        ok: true,
        removed: result.removed,
        entries: result.entries
      }
    }
  )
}
