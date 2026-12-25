import {
  PRESENTATION_CHECK_OFFICE_CHANNEL,
  PRESENTATION_CLEAR_CACHE_CHANNEL,
  PRESENTATION_CONVERT_PDF_CHANNEL
} from '../../shared/presentation/presentation-types'
import { registerLazyIpcHandleGroup } from './lazy-ipc-handle-group'

const PRESENTATION_HANDLE_CHANNELS = [
  PRESENTATION_CHECK_OFFICE_CHANNEL,
  PRESENTATION_CONVERT_PDF_CHANNEL,
  PRESENTATION_CLEAR_CACHE_CHANNEL
] as const

export function registerLazyPresentationHandlers(): void {
  registerLazyIpcHandleGroup(PRESENTATION_HANDLE_CHANNELS, async (ipc) => {
    const { registerPresentationHandlers } = await import('./presentation-ipc')
    registerPresentationHandlers(ipc)
  })
}
