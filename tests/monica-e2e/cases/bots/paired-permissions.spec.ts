import type { Locator } from '@playwright/test'
import { PairedServerServersResult } from '../../../../src/shared/rpc-contract/paired-server-asks-params'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { evidence } from '../../support/evidence'
import { fullDesktopPair } from '../../support/full-desktop-pair'
import { pointNotes } from '../../support/point-notes'
import { test } from '../../support/read-only-pair'
import { handleStatusNotice } from '../../support/status-notice'

const host = '配对协作机'
const inspect = '在设置的 Bots 页查看本机接收任务和发送文件两列'
const change = '只允许接收任务，退出设置再打开，复核同一行两项授权'
const reverse = '单独允许发文件，再关闭接收任务并重开设置'

async function center(control: Locator) {
  const rect = await control.boundingBox()
  if (!rect || !rect.width || !rect.height) {
    throw new Error('未取得可见列名或开关的位置')
  }
  return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }
}

test.use({ trace: 'off' })
test(
  'M208-10 · 在同一台电脑的设置行分别允许接任务和发文件，重开后只保留所选权限',
  {
    annotation: [
      ...pointNotes('M208', {
        'permissions/row': inspect,
        'permissions/save': [inspect, change, reverse]
      }),
      { type: '环境', description: '本机双进程' },
      { type: '场景', description: '在访客桌面决定是否接受配对主机的任务及是否允许向它发送文件。' },
      {
        type: '前提',
        description: 'Windows 两份临时配置，仅回环完全访问，未设置自动接单或发文件。'
      },
      {
        type: '范围',
        description: '核对本机设置行、列位置和实际授权读回，不发送任务、文件，不验同名主机。'
      }
    ]
  },
  async ({ pair }, info) => {
    const page = pair.guest.page
    await handleStatusNotice(page)
    const pairing = await fullDesktopPair(pair, host)
    try {
      const id = await pairing.connect(false)
      const section = page
        .getByRole('heading', {
          name: /跨电脑 Bot 协作|Bot collaboration between computers/i
        })
        .locator('xpath=ancestor::section[1]')
      const row = section
        .locator('[data-inset-row]')
        .filter({ has: page.getByTitle(host, { exact: true }) })
      const task = row.getByRole('switch', {
        name: /接受来自 .* 的 Bot 任务|Accept Bot tasks from/i
      })
      const file = row.getByRole('switch', { name: /向 .* 发送文件|Send files to/i })
      const close = async () => {
        await page
          .locator('[data-settings-sidebar]')
          .getByRole('button', { name: /^(返回应用|Back to app)$/i })
          .click()
        await expect(section).toBeHidden()
      }
      const open = async () => {
        await page.evaluate(() => {
          const state = window.__store!.getState()
          state.openSettingsTarget({ pane: 'bots', repoId: null })
          state.openSettingsPage()
        })
        await expect(row).toHaveCount(1, { timeout: 30000 })
        await row.scrollIntoViewIfNeeded()
        await expect(row).toBeVisible()
      }
      const verify = async (accept: boolean, send: boolean) => {
        await expect(task).toHaveAttribute('aria-checked', String(accept))
        await expect(file).toHaveAttribute('aria-checked', String(send))
        await expect
          .poll(async () => {
            const reply = await page.evaluate(() =>
              window.api.runtime.call({ method: 'pairedServerAsks.servers', params: {} })
            )
            if (!reply.ok) {
              throw new Error('无法读取本机协作设置')
            }
            return PairedServerServersResult.parse(reply.result)
              .servers.filter((s) => s.environmentId === id)
              .map((s) => ({
                name: s.serverName,
                tasks: s.access === 'allowed',
                files: s.fileAccess === undefined ? 'unsupported' : s.fileAccess === 'allowed'
              }))
          })
          .toEqual([{ name: host, tasks: accept, files: send }])
      }
      const proof = await evidence(page, info)
      try {
        await proof.check(
          inspect,
          '同一主机只有一行，两个开关均未允许，分别位于接收任务、发送文件列的正下方。',
          section,
          async () => {
            await open()
            await verify(false, false)
            const a = await center(task)
            const b = await center(file)
            const tasks = await center(section.getByText(/^(接收任务|Accept tasks)$/i))
            const files = await center(section.getByText(/^(发送文件|Send files)$/i))
            expect(a.x).toBeLessThan(b.x)
            expect(Math.abs(a.y - b.y)).toBeLessThanOrEqual(2)
            expect(Math.abs(a.x - tasks.x)).toBeLessThanOrEqual(3)
            expect(Math.abs(b.x - files.x)).toBeLessThanOrEqual(3)
            expect(tasks.y).toBeLessThan(a.y)
            expect(files.y).toBeLessThan(b.y)
            return `主机一行两项均关闭。两列中心与开关横向差分别为 ${Math.abs(a.x - tasks.x)}、${Math.abs(b.x - files.x)} 像素。`
          },
          ['M208/permissions/row', 'M208/permissions/save']
        )
        await proof.check(
          change,
          '重开后仅接收任务开启，发文件仍需询问。',
          section,
          async () => {
            await task.click()
            await verify(true, false)
            await close()
            await open()
            await verify(true, false)
            return '原配对记录与重开的设置均只允许接收任务。'
          },
          ['M208/permissions/save']
        )
        await proof.check(
          reverse,
          '允许发文件不影响接单。单独关闭接单后重开，只有发文件保持允许。',
          section,
          async () => {
            await file.click()
            await verify(true, true)
            await task.click()
            await verify(false, true)
            await close()
            await open()
            await verify(false, true)
            return '两项均开启后单独关闭接单。重开后设置与配对记录都只允许发送文件。'
          },
          ['M208/permissions/save']
        )
        await file.click()
        await verify(false, false)
      } finally {
        await proof.close()
      }
    } finally {
      await pairing.revoke()
    }
  }
)
