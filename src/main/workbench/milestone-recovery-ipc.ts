import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import { join } from 'node:path'
import { MilestoneRecoveryKeySchema } from '../../shared/workbench/milestone-recovery'
import { getCanonicalUserDataPath } from '../persistence/loading-store/user-data-path'
import { mainWindowWebContents } from '../window/app-window-registry'
import { withSpan } from '../observability/tracer'
import { readLegacyMilestoneRecovery } from './milestone-recovery'

export function registerMilestoneRecoveryHandlers(): void {
  const authorize = (event: IpcMainInvokeEvent) => {
    if (event.sender !== mainWindowWebContents() || event.senderFrame !== event.sender.mainFrame) {
      throw new Error('本机草案恢复只允许当前应用窗口访问')
    }
  }
  ipcMain.handle('workbench:milestone-recovery-read', (event, key: unknown) => {
    authorize(event)
    return withSpan(
      'workbench.milestoneRecovery.read',
      () =>
        readLegacyMilestoneRecovery(
          join(getCanonicalUserDataPath(), 'workbench', 'milestone-drafts'),
          MilestoneRecoveryKeySchema.parse(key)
        ),
      { kind: 'server' }
    )
  })
}
