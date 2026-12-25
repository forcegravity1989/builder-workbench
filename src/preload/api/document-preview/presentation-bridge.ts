import { ipcRenderer } from 'electron'
import {
  PRESENTATION_CHECK_OFFICE_CHANNEL,
  PRESENTATION_CLEAR_CACHE_CHANNEL,
  PRESENTATION_CONVERT_PDF_CHANNEL,
  type PresentationCacheClearResult,
  type PresentationOfficeStatus,
  type PresentationPdfConvertResult
} from '../../../shared/presentation/presentation-types'

export type PresentationApi = {
  checkOffice: () => Promise<PresentationOfficeStatus>
  convertToPdf: (filePath: string) => Promise<PresentationPdfConvertResult>
  clearCache: () => Promise<PresentationCacheClearResult>
}

export const presentationApi: PresentationApi = {
  checkOffice: () => ipcRenderer.invoke(PRESENTATION_CHECK_OFFICE_CHANNEL),
  convertToPdf: (filePath: string) =>
    ipcRenderer.invoke(PRESENTATION_CONVERT_PDF_CHANNEL, filePath),
  clearCache: () => ipcRenderer.invoke(PRESENTATION_CLEAR_CACHE_CHANNEL)
}
