import { ipcRenderer } from 'electron'
import {
  PRESENTATION_CHECK_OFFICE_CHANNEL,
  PRESENTATION_CONVERT_PDF_CHANNEL,
  type PresentationOfficeStatus,
  type PresentationPdfConvertResult
} from '../../../shared/presentation/presentation-types'

export type PresentationApi = {
  checkOffice: () => Promise<PresentationOfficeStatus>
  convertToPdf: (filePath: string) => Promise<PresentationPdfConvertResult>
}

export const presentationApi: PresentationApi = {
  checkOffice: () => ipcRenderer.invoke(PRESENTATION_CHECK_OFFICE_CHANNEL),
  convertToPdf: (filePath: string) => ipcRenderer.invoke(PRESENTATION_CONVERT_PDF_CHANNEL, filePath)
}
