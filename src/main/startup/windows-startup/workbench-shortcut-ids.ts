import { join } from 'node:path'
import { app, shell } from 'electron'
import { MONICA_DISPLAY_NAME } from '../../../shared/i18n/monica-display-name'
import { isWorkbenchProduct } from '../workbench-product'

// NSIS keeps existing links on upgrade. Only repair the old Orca ID for this install.
export function repairWorkbenchShortcutIds(appUserModelId: string): void {
  if (!isWorkbenchProduct() || appUserModelId === 'com.stablyai.orca') {
    return
  }
  const windows = join(app.getPath('appData'), 'Microsoft', 'Windows')
  const name = `${MONICA_DISPLAY_NAME}.lnk`
  for (const link of [
    join(windows, 'Start Menu', 'Programs', name),
    join(windows, 'Internet Explorer', 'Quick Launch', 'User Pinned', 'TaskBar', name)
  ]) {
    try {
      const { target, appUserModelId: oldId } = shell.readShortcutLink(link)
      if (
        oldId === 'com.stablyai.orca' &&
        target.toLowerCase() === process.execPath.toLowerCase()
      ) {
        shell.writeShortcutLink(link, 'update', { target, appUserModelId })
      }
    } catch {
      // Missing, unreadable or locked shortcuts must never block startup.
    }
  }
}
