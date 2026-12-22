import { ipcMain, type WebContents, type WebFrameMain } from 'electron'
import { MAIN_WINDOW_KEY } from '../../shared/window-ownership/window-claims'
import type { WindowWriteAttribution } from '../observability/window-write-attribution'
import { hasFullTrustWindow, windowOfSender } from '../window/app-window-registry'
import type {
  RendererCheckpointStage,
  RendererShutdownCapture,
  RendererShutdownCheckpointService,
  ShutdownCheckpointResult
} from '../core-desktop/renderer-shutdown-checkpoint-service'

export function registerRendererShutdownCheckpointHandler(
  checkpoints: RendererShutdownCheckpointService
): void {
  // beforeunload cannot await; sync reply confirms staging while navigation paths separately join durability.
  // Windows stage concurrently during installation. A later save in another window
  // must never stand in for this document's durability result.
  const pending = new WeakMap<
    WebContents,
    { frame: WebFrameMain; durable: Promise<ShutdownCheckpointResult> }
  >()

  ipcMain.on('app:stage-before-unload-sync', (event, args: RendererShutdownCapture) => {
    const frame = event.senderFrame
    if (!frame || frame !== event.sender.mainFrame) {
      event.returnValue = { ok: false, error: 'Unauthorized shutdown checkpoint frame' }
      return
    }
    const sender = windowOfSender(event.sender)
    const writer: WindowWriteAttribution | null = sender
      ? sender.trust === 'full'
        ? {
            windowKey: sender.windowKey,
            windowKind: sender.kind,
            webContentsId: sender.webContentsId
          }
        : null
      : hasFullTrustWindow()
        ? null
        : {
            windowKey: MAIN_WINDOW_KEY,
            ...(typeof event?.sender?.id === 'number' ? { webContentsId: event.sender.id } : {})
          }
    let staged: RendererCheckpointStage['staged']
    if (!writer) {
      staged = { ok: false, error: 'Unauthorized shutdown checkpoint sender' }
    } else {
      const result = checkpoints.stage(args, writer.windowKey, writer)
      pending.set(event.sender, { frame, durable: result.durable })
      staged = result.staged
    }
    event.returnValue = staged
  })

  ipcMain.handle(
    'app:await-before-unload-checkpoint',
    async (event): Promise<ShutdownCheckpointResult> => {
      const frame = event.senderFrame
      if (!frame || frame !== event.sender.mainFrame) {
        return { ok: false }
      }
      const stage = pending.get(event.sender)
      // A fresh window can close before the persistence listener has mounted.
      if (!stage) {
        return { ok: true }
      }
      return stage.frame === frame ? stage.durable : { ok: false }
    }
  )
}
