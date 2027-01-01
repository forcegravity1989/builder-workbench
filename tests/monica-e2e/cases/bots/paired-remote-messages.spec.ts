import type { Page } from '@playwright/test'
import { PairedServerServersResult } from '../../../../src/shared/rpc-contract/paired-server-asks-params'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { evidence } from '../../support/evidence'
import { fullDesktopPair } from '../../support/full-desktop-pair'
import { pointNotes } from '../../support/point-notes'
import { test } from '../../support/read-only-pair'
import { handleStatusNotice } from '../../support/status-notice'

const localName = '测试电脑甲'
const hostName = '测试电脑乙'
const change = '从甲的设置打开乙的「来自其他电脑的消息」，只允许接收甲的消息'
const reset = '退出设置再进入，关闭乙的消息许可，对照两台电脑各自的授权记录'

async function access(page: Page, environment: string) {
  const reply = await page.evaluate(() =>
    window.api.runtime.call({ method: 'pairedServerAsks.servers', params: {} })
  )
  if (!reply.ok) {
    throw new Error('无法读取本机配对设置')
  }
  return PairedServerServersResult.parse(reply.result)
    .servers.filter((s) => s.environmentId === environment)
    .map((s) => ({
      name: s.serverName,
      tasks: s.access,
      files: s.fileAccess,
      supported: s.supported
    }))
}

test.use({ trace: 'off' })
test(
  'M208-18 · 从本机切换另一台电脑的消息许可，不改变本机的任务和文件许可',
  {
    annotation: [
      ...pointNotes('M208', { 'permissions/messages': [change, reset] }),
      { type: '环境', description: '本机双进程' },
      {
        type: '场景',
        description: '甲乙双向配对。在甲的设置中修改乙是否持续接收来自甲的 Bot 消息。'
      },
      { type: '前提', description: 'Windows 两份临时桌面使用回环完全访问。双方均未设置持久许可。' },
      {
        type: '范围',
        description:
          '核对两个主机各自的本机授权、远端设置行以及重新打开后的状态。未投递任务或附件。'
      }
    ]
  },
  async ({ pair }, info) => {
    const page = pair.guest.page
    const other = pair.host.page
    await handleStatusNotice(page)
    await handleStatusNotice(other)
    const forward = await fullDesktopPair(pair, hostName)
    try {
      const reverse = await fullDesktopPair({ host: pair.guest, guest: pair.host }, localName)
      try {
        const remoteId = await forward.connect(false)
        const localId = await reverse.connect(false)
        const proof = await evidence(page, info)
        try {
          const remote = page
            .getByRole('heading', { name: /来自其他电脑的消息|Messages from other computers/i })
            .locator('xpath=ancestor::section[1]')
          const row = remote
            .locator('[data-inset-row]')
            .filter({ has: page.getByTitle(localName, { exact: true }) })
          const local = page
            .getByRole('heading', { name: /跨电脑 Bot 协作|Bot collaboration between computers/i })
            .locator('xpath=ancestor::section[1]')
            .locator('[data-inset-row]')
            .filter({ has: page.getByTitle(hostName, { exact: true }) })
          const toggle = row.getByRole('switch')
          const open = async () => {
            await page.evaluate(() => {
              const s = window.__store!.getState()
              s.openSettingsTarget({ pane: 'bots', repoId: null })
              s.openSettingsPage()
            })
            await expect(local.getByRole('switch')).toHaveCount(2, { timeout: 30000 })
            await expect(toggle).toHaveCount(1, { timeout: 30000 })
            await row.scrollIntoViewIfNeeded()
            await expect(toggle).toBeEnabled()
            await expect(toggle).toHaveAccessibleName(new RegExp(localName))
          }
          const initial = (name: string) => [{ name, tasks: null, files: null, supported: true }]
          const check = async (tasks: 'allowed' | 'dismissed' | null) => {
            await expect
              .poll(() => access(other, localId), { timeout: 30000 })
              .toEqual([{ ...initial(localName)[0], tasks }])
            expect(await access(page, remoteId)).toEqual(initial(hostName))
            await expect(toggle).toHaveAttribute('aria-checked', String(tasks === 'allowed'))
            await expect(local.getByRole('switch', { checked: false })).toHaveCount(2)
          }
          await proof.check(
            change,
            '乙的对应行只有消息开关。开启后，乙只记住消息授权，甲的两项值均不变。',
            row,
            async () => {
              await expect
                .poll(() => access(page, remoteId), { timeout: 30000 })
                .toEqual(initial(hostName))
              await open()
              await check(null)
              await toggle.click()
              await check('allowed')
              return '乙的消息许可由未设置变为允许，乙的文件许可和甲的两项许可均仍未设置。'
            },
            ['M208/permissions/messages']
          )
          await proof.check(
            reset,
            '重开后仍只有消息开关且为开启。关闭后乙恢复每次询问，其余三项原值保留。',
            row,
            async () => {
              await page
                .locator('[data-settings-sidebar]')
                .getByRole('button', { name: /^(返回应用|Back to app)$/i })
                .click()
              await expect(remote).toBeHidden()
              await open()
              await check('allowed')
              await toggle.click()
              await check('dismissed')
              return '重开后乙的开关仍开启。关闭后乙的消息许可读回每次询问，未出现文件开关，其他三项未改变。'
            },
            ['M208/permissions/messages']
          )
        } finally {
          await proof.close()
        }
      } finally {
        await reverse.revoke()
      }
    } finally {
      await forward.revoke()
    }
  }
)
