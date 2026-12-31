import type { ElectronApplication, Page } from '@playwright/test'
import { expect } from '../../e2e/app-fixtures/workbench-app'

// The same status transitions as Orca's update-status-error-details. Only the
// disposable Electron fixture may accept the stub. Never download or run an installer.
export async function prepareUpdateCard(page: Page, electronApp: ElectronApplication) {
  const state = await electronApp.evaluateHandle(({ ipcMain, app }) => {
    if (app.isPackaged || !process.env.ORCA_E2E_USER_DATA_DIR) {
      throw new Error('只能在临时开发版中拦截升级')
    }
    const calls = { downloads: 0, installs: 0 }
    ipcMain.removeHandler('updater:download')
    ipcMain.removeHandler('updater:quitAndInstall')
    ipcMain.handle('updater:download', () => {
      calls.downloads++
    })
    ipcMain.handle('updater:quitAndInstall', () => {
      calls.installs++
      return { accepted: false, reason: 'busy' }
    })
    return calls
  })
  const requests = () => state.evaluate((s) => s.installs)
  const version = '98.0.1'
  await page.evaluate((v) => {
    const store = window.__store!.getState()
    store.setUpdateStatus({ state: 'checking', userInitiated: true })
    store.setUpdateStatus({ state: 'available', version: v, changelog: null })
  }, version)
  const button = (name: RegExp) => page.getByRole('complementary').getByRole('button', { name })
  await button(/^(下载|Update)$/).click()
  await expect.poll(() => state.evaluate((s) => s.downloads)).toBe(1)
  await page.evaluate(
    (v) =>
      window.__store!.getState().setUpdateStatus({ state: 'downloading', percent: 60, version: v }),
    version
  )
  await expect(page.getByRole('complementary').getByRole('progressbar')).toBeVisible()
  await page.evaluate(
    (v) => window.__store!.getState().setUpdateStatus({ state: 'downloaded', version: v }),
    version
  )
  const restart = button(/^(升级并重启|Restart to Update)$/)
  await expect(restart).toBeVisible()
  await expect(page.getByRole('complementary').getByRole('progressbar')).toHaveCount(0)
  expect(await requests()).toBe(0)
  return { restart, requests }
}
