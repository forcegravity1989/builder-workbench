import { randomUUID } from 'node:crypto'
import { readdirSync, existsSync } from 'node:fs'
import path from 'node:path'
import { test, expect, type Page } from '@playwright/test'
import {
  desktopShot,
  install,
  readProfile,
  seed,
  withProgram
} from '../../support/installed-runtime'
import { pointNotes } from '../../support/point-notes'
import { handleStatusNotice } from '../../support/status-notice'

const action = '关闭分享使用数据后查看设置，退出并重启安装版'
async function privacy(page: Page) {
  await handleStatusNotice(page)
  await page
    .locator('[data-workbench-rail]')
    .getByRole('button', { name: /^(设置|Settings)$/i })
    .click()
  await page
    .locator('[data-settings-sidebar]')
    .getByText(/^(隐私与遥测|Privacy & Telemetry)$/i)
    .click()
  return page
    .locator('[data-settings-section="privacy"]')
    .getByRole('switch', { name: /^(共享使用数据|Share usage data)$/i })
}
test(
  'M020-04 · 推广版主动关闭使用统计后，重启仍然关闭',
  {
    annotation: [
      ...pointNotes('M020', { 'consent/off': action }),
      { type: '环境', description: '隔离安装版' },
      { type: '场景', description: '推广版迁移后主动关闭可选用量，再次启动查看生效状态。' },
      {
        type: '前提',
        description: '断网的全新一次性 Windows 虚拟机，旧安装包已含推广版迁移，无管理或环境限制。'
      },
      {
        type: '范围',
        description: '查界面、独立进程生效状态与待发文件，不连外部服务，不证明接收端无补发。'
      }
    ]
  },
  async ({ browserName }, info) => {
    expect(browserName).toBe('chromium')
    test.skip(
      process.env.MONICA_E2E_CASE !== 'M020-04' || process.env.MONICA_E2E_INSTALLED !== '1',
      '仅在显式选择的隔离机运行'
    )
    expect(process.platform).toBe('win32')
    expect(
      Object.keys(process.env).filter((key) =>
        /^GIT_|^ORCA_|^WORKBENCH_|^VITE_|^ELECTRON_RUN_AS_NODE$/i.test(key)
      )
    ).toEqual([])
    const runId = randomUUID().replaceAll('-', '')
    await test.step(action, async () => {
      const expected = '关闭后保存的偏好和实际状态均禁用，再次启动仍为用户关闭，未留下待发批次。'
      await info.attach('预期', {
        body: JSON.stringify({ action, expected }),
        contentType: 'application/json'
      })
      const installed = await install(runId, 'Old')
      const profile = seed(installed, 'workbench')
      const pending = path.join(profile.folder, 'monica-usage-pending')
      let firstPid = 0
      for (const first of [true, false]) {
        await withProgram(installed.exe, async (shell) => {
          if (first) {
            firstPid = shell.pid
          } else {
            expect(shell.pid).not.toBe(firstPid)
          }
          const page = shell.page
          const status = () =>
            page.evaluate(async () => ({
              consent: await window.api.telemetryGetConsentState(),
              preference: (await window.api.settings.get()).telemetry?.optedIn,
              migrated: (await window.api.settings.get()).telemetry?.workbenchDefaultOnApplied
            }))
          const disabled = {
            consent: { effective: 'disabled', reason: 'user_opt_out' },
            preference: false,
            migrated: true
          }
          if (!first) {
            expect(await status()).toEqual(disabled)
          }
          if (first) {
            await readProfile(shell, profile)
          }
          const toggle = await privacy(page)
          if (first) {
            await expect(toggle).toBeChecked()
            expect(await status()).toEqual({
              consent: { effective: 'enabled' },
              preference: true,
              migrated: true
            })
            await toggle.click()
          }
          await expect(toggle).not.toBeChecked()
          await expect.poll(status).toEqual(disabled)
          await desktopShot(shell, info, action, first ? '关闭后' : undefined)
          await page
            .locator('[data-settings-sidebar]')
            .getByText(/^(通用|General)$/i)
            .click()
          await expect(page.locator('[data-settings-section="general"]')).toBeVisible()
          expect(await status()).toEqual(disabled)
        })
      }
      expect(
        existsSync(pending) ? readdirSync(pending).filter((name) => /\.(json|tmp)$/.test(name)) : []
      ).toEqual([])
      await info.attach('实测', {
        body: '迁移后首次已启用，主动关闭后两个进程均返回用户关闭，第二次退出后无本地待发文件。',
        contentType: 'text/plain'
      })
      await info.attach('已核对条件', {
        body: JSON.stringify({ action, ids: ['M020/consent/off'] }),
        contentType: 'application/json'
      })
    })
  }
)
