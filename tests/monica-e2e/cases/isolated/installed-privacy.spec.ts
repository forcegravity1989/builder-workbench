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
import { createTree, usageReceiver } from './installed-usage-receiver'

const action = '关闭统计后重启创建工作树，再开启统计并连续创建两棵工作树'
const ids = ['M020/consent/off', 'M020/transport/receive']
const closeSettings = (page: Page) =>
  page.getByRole('button', { name: /^(关闭设置|Close settings)$/i }).click()
async function privacy(page: Page) {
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
  'M020-04 · 推广版关闭统计重启后不补发，重新开启后接收两次创建操作',
  {
    annotation: [
      ...pointNotes('M020', { 'consent/off': action, 'transport/receive': action }),
      { type: '环境', description: '隔离安装版' },
      {
        type: '场景',
        description: '用本轮推广版迁移旧设置，关闭统计后重启，重新启用后在接收端核对创建记录。'
      },
      {
        type: '前提',
        description:
          '断网的全新一次性 Windows 虚拟机，本轮新版安装包已含推广版迁移和工作树用量上报，无管理或环境限制。'
      },
      {
        type: '范围',
        description:
          '用断网安装版创建空白终端工作树。替换用量登记凭据和接收地址，原始请求体由回环服务落盘，不验外网、正式登记及工件额度。'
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
      const expected =
        '关闭后保存的偏好和实际状态均禁用，再次启动仍为用户关闭，未留下待发批次。重新启用后同批收到两次创建，未补发关闭期间的操作。'
      await info.attach('预期', {
        body: JSON.stringify({ action, expected }),
        contentType: 'application/json'
      })
      const installed = await install(runId, 'Profile')
      const profile = seed(installed, 'workbench')
      const pending = path.join(profile.folder, 'monica-usage-pending')
      const receiver = await usageReceiver()
      try {
        let firstPid = 0
        let disabledAt = 0
        let installation = ''
        const starts: number[] = []
        for (const first of [true, false]) {
          await withProgram(installed.exe, async (shell) => {
            await receiver.route(shell)
            await handleStatusNotice(shell.page)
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
              const id = await page.evaluate(
                async () => (await window.api.settings.get()).telemetry?.installId
              )
              if (!id) {
                throw new Error('安装版未提供设备编号')
              }
              installation = id
              starts.push(await createTree(page, profile))
              await receiver.check(installation, starts)
            }
            const toggle = await privacy(page)
            if (first) {
              await expect(toggle).toBeChecked()
              expect(await status()).toEqual({
                consent: { effective: 'enabled' },
                preference: true,
                migrated: true
              })
              disabledAt = Date.now()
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
            if (!first) {
              await closeSettings(page)
              await createTree(page, profile)
              expect(await status()).toEqual(disabled)
            }
          })
        }
        expect(
          existsSync(pending)
            ? readdirSync(pending).filter((name) => /\.(json|tmp)$/.test(name))
            : []
        ).toEqual([])
        await receiver.check(installation, starts, disabledAt)
        await withProgram(installed.exe, async (shell) => {
          await receiver.route(shell)
          await handleStatusNotice(shell.page)
          const page = shell.page
          const toggle = await privacy(page)
          await expect(toggle).not.toBeChecked()
          await toggle.click()
          await expect(toggle).toBeChecked()
          await expect
            .poll(() => page.evaluate(() => window.api.telemetryGetConsentState()))
            .toEqual({ effective: 'enabled' })
          await closeSettings(page)
          starts.push(await createTree(page, profile))
          starts.push(await createTree(page, profile))
          await receiver.check(installation, starts, disabledAt)
        })
        await receiver.check(installation, starts, disabledAt)
      } finally {
        await receiver.close()
      }
      await info.attach('实测', {
        body: '迁移后首次已启用，主动关闭后两个进程均返回用户关闭，第二次退出后无本地待发文件。同一安装编号首次收到一次创建，重新启用后同批收到两次不同编号的创建，未补发关闭时的操作。',
        contentType: 'text/plain'
      })
      await info.attach('已核对条件', {
        body: JSON.stringify({ action, ids }),
        contentType: 'application/json'
      })
    })
  }
)
