import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { launchHeadlessPairedRuntimeHost } from '../../../e2e/app-fixtures/headless-paired-runtime-host'
import { selectPairedRuntimeEnvironment } from '../../../e2e/app-fixtures/paired-client-runtime-environment'
import { evidence, test } from '../../support/evidence'
import { pointNotes } from '../../support/point-notes'
import { verifyRuntimeListener } from '../../support/loopback'
import { handleStatusNotice } from '../../support/status-notice'

test.use({ trace: 'off' })
const action = '在设置切换到配对主机，点击安装 CodeHub CLI'
test(
  'M019-02 · 选中配对主机时仍只向本机请求安装 CodeHub',
  {
    annotation: [
      ...pointNotes('M019', { 'desktop/target': action }),
      { type: '环境', description: '本机双进程' },
      {
        type: '前提',
        description: '两份隔离配置在本机配对，模拟本机未安装、另一端已安装，只记录请求。'
      },
      { type: '场景', description: '选择另一端查看集成，在本机补装缺少的工具。' },
      {
        type: '范围',
        description:
          '核对桌面请求、安装中状态和完成后的复查，不运行安装命令，不确认两台物理机器的文件。'
      }
    ]
  },
  async ({ workbenchPage: page, electronApp }, info) => {
    test.skip(
      process.platform !== 'win32' || process.env.MONICA_E2E_PAIRED !== '1',
      '只在显式配对环境运行'
    )
    info.setTimeout(180000)
    await handleStatusNotice(page)
    const host = await launchHeadlessPairedRuntimeHost({ loopbackOnly: true })
    const stub = (app: typeof electronApp, installed: boolean) =>
      app.evaluateHandle(({ ipcMain, app }, ready) => {
        if (app.isPackaged || !process.env.ORCA_E2E_USER_DATA_DIR) {
          throw new Error('必须为测试进程')
        }
        const state: { ready: boolean; calls: string[]; checks: number } = {
          ready,
          calls: [],
          checks: 0
        }
        ipcMain.removeHandler('cliInstall:start')
        ipcMain.handle('cliInstall:start', (_event, { cli }) => {
          state.calls.push(cli)
          return { started: true }
        })
        ipcMain.removeHandler('preflight:check')
        ipcMain.handle('preflight:check', () => {
          state.checks++
          return {
            git: { installed: true },
            gh: { installed: false, authenticated: false },
            glab: { installed: false, authenticated: false },
            codehub: { installed: state.ready, authenticated: false }
          }
        })
        return state
      }, installed)
    try {
      const local = await stub(electronApp, false)
      const remote = await stub(host.app, true)
      await verifyRuntimeListener(host.userDataDir, host.app.process().pid!)
      const name = '安装测试主机'
      const environment = await selectPairedRuntimeEnvironment(page, {
        name,
        pairingUrl: host.offer.pairingUrl,
        reusedProfile: false
      })
      const proof = await evidence(page, info)
      try {
        await page.evaluate(() => {
          const state = window.__store!.getState()
          state.openSettingsTarget({ pane: 'git', repoId: null })
          state.openSettingsPage()
        })
        await page
          .locator('[data-settings-sidebar]')
          .getByText(/^(集成|Integrations)$/i)
          .click()
        const picker = page.getByRole('combobox', { name: /^(主机|Host)$/i })
        await picker.click()
        await page
          .getByRole('option')
          .filter({ has: page.getByText(name, { exact: true }) })
          .click()
        const card = page.locator('#integrations-codehub')
        const button = card.getByRole('button', { name: /^(安装|Install) CodeHub CLI$/i })
        const expand = card.locator('button[aria-expanded="false"]').filter({ hasText: 'CodeHub' })
        await expect(card).toBeVisible()
        if (await expand.isVisible()) {
          await expand.click()
        }
        await proof.check(
          action,
          '工具显示缺少，只有本机收到一次安装请求。完成后显示尚未认证，主机选择没变。',
          card,
          async () => {
            await expect(picker.getByText(name, { exact: true })).toBeVisible()
            await expect(button).toBeVisible()
            const baseline = await local.evaluate((s) => s.checks)
            expect(baseline).toBeGreaterThan(0)
            await button.click()
            await expect.poll(() => local.evaluate((s) => s.calls)).toEqual(['codehub'])
            await expect(card.getByRole('button', { name: /安装中|Installing/i })).toBeDisabled()
            await proof.screen('本机安装中')
            await local.evaluate((s) => {
              s.ready = true
            })
            const win = await electronApp.browserWindow(page)
            await win.evaluate((w) =>
              w.webContents.send('cliInstall:finished', { cli: 'codehub', ok: true })
            )
            await expect(card.getByText(/^(未通过身份验证|Not authenticated)$/i)).toBeVisible()
            await expect(picker.getByText(name, { exact: true })).toBeVisible()
            expect(await local.evaluate((s) => s.checks)).toBeGreaterThan(baseline)
            expect(await remote.evaluate((s) => s)).toMatchObject({ calls: [], ready: true })
            expect(await local.evaluate((s) => s.calls)).toEqual(['codehub'])
            return '本机请求一次并复查为已安装未认证，配对进程未收到安装请求。'
          },
          ['M019/desktop/target']
        )
      } finally {
        await proof.close()
        await page.evaluate(async (id) => {
          await window.__store!.getState().setActiveRuntimeEnvironmentPreference(null)
          await window.api.runtimeEnvironments.remove({ selector: id })
        }, environment)
      }
    } finally {
      await host.dispose()
    }
  }
)
