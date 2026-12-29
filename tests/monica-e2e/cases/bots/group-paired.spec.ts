import type { Page } from '@playwright/test'
import { BotGroupSchema } from '../../../../src/shared/bots/bot-group-record-schema'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { evidence } from '../../support/evidence'
import { fullDesktopPair } from '../../support/full-desktop-pair'
import { withLocalBots } from '../../support/local-bots'
import { pointNotes } from '../../support/point-notes'
import { test } from '../../support/read-only-pair'

const create = '在本机新建群组，选择本机助手和配对主机助手'
const restart = '重启建群桌面，重新连接原主机'
const edit = '在群组菜单管理成员，追加本机复核助手'
const name = '跨主机核对组'

async function groups(page: Page) {
  const records = await page.evaluate(async () => {
    const response = await window.api.runtime.call({ method: 'bots.groups.list' })
    const result =
      response && typeof response === 'object' && 'result' in response ? response.result : null
    if (
      !result ||
      typeof result !== 'object' ||
      !('groups' in result) ||
      !Array.isArray(result.groups)
    ) {
      throw new Error('无法读取本机群组')
    }
    return result.groups
  })
  return BotGroupSchema.pick({
    id: true,
    name: true,
    hostId: true,
    members: true,
    remoteMembers: true
  })
    .array()
    .parse(records)
    .map((group) => ({
      id: group.id,
      name: group.name,
      host: group.hostId,
      local: group.members.map((m) => m.botId).sort(),
      remote: group.remoteMembers?.map((m) => [m.environmentId, m.botId])
    }))
}

async function sidebar(page: Page, remote: string) {
  const list = page.locator('[data-bot-sidebar-list]')
  const expand = page.getByRole('button', { name: /展开 Bots|Expand Bots/i })
  await expect(list.or(expand).filter({ visible: true }).first()).toBeVisible()
  if (await expand.isVisible()) {
    await expand.click()
  }
  await expect(list.getByText(remote, { exact: true })).toBeVisible({ timeout: 30000 })
  return list
}

test.use({ trace: 'off' })
test(
  'M206-01 · 跨主机建群后重启并追加成员，原群编号和远端身份不变',
  {
    annotation: [
      ...pointNotes('M206', {
        'create/one': create,
        'create/restart': [create, restart],
        'create/edit': [create, edit]
      }),
      { type: '环境', description: '本机双进程' },
      {
        type: '场景',
        description: '建群桌面通过普通配对加入另一桌面的助手，重启后从同一个群管理成员。'
      },
      {
        type: '前提',
        description: '两份空白 Windows 配置，仅回环配对，助手延后问候，不发送消息。'
      },
      { type: '范围', description: '仅验本机加一台配对主机，未验多台远端、物理双机或消息转发。' }
    ]
  },
  async ({ pair }, info) => {
    const { guest, host } = pair
    await withLocalBots(
      () => guest.page,
      ['本机起草助手', '本机复核助手'],
      async ([local, extra]) => {
        await withLocalBots(host.page, ['远端校对助手'], async ([remote]) => {
          const pairing = await fullDesktopPair(pair, '协作主机乙')
          let id = ''
          try {
            const environment = await pairing.connect(false)
            const list = await sidebar(guest.page, remote.name)
            const row = (page: Page) =>
              page.locator('[data-bot-sidebar-list]').getByText(name, { exact: true })
            const check = async (updated = false) => {
              await expect(row(guest.page)).toBeVisible({ timeout: 30000 })
              const saved = await groups(guest.page)
              expect(saved).toHaveLength(1)
              expect(saved[0].id).toBeTruthy()
              id ||= saved[0].id
              expect(saved).toEqual([
                {
                  id,
                  name,
                  host: 'local',
                  local: updated ? [local.id, extra.id].sort() : [local.id],
                  remote: [[environment, remote.id]]
                }
              ])
              return `群组 ${id}，本机 ${saved[0].local.length} 名，配对主机 1 名，逐一核对成员标识一致。`
            }
            const proof = await evidence(guest.page, info)
            try {
              await proof.check(
                create,
                '建群窗口关闭，侧栏出现新群，群主端记录两端各一位指定助手。',
                list,
                async () => {
                  const page = guest.page
                  expect(await groups(page)).toEqual([])
                  await page
                    .getByRole('button', { name: /新建 bot 或群组|New bot or group/i })
                    .click()
                  await page.getByRole('menuitem', { name: /新建群组|New group/i }).click()
                  const dialog = page
                    .getByRole('dialog')
                    .filter({ has: page.locator('#bot-group-name') })
                  await dialog.locator('#bot-group-name').fill(name)
                  for (const bot of [local, remote]) {
                    const option = dialog.getByRole('checkbox').filter({ hasText: bot.name })
                    await option.click()
                    await expect(option).toBeChecked()
                  }
                  await dialog.getByRole('button', { name: /^(创建|Create)$/ }).click()
                  await expect(dialog).toBeHidden({ timeout: 30000 })
                  return check()
                },
                ['M206/create/one', 'M206/create/restart', 'M206/create/edit']
              )
            } finally {
              await proof.close()
            }
            const pid = guest.pid
            await guest.restart()
            const next = await evidence(guest.page, info)
            try {
              const page = guest.page
              await next.check(
                restart,
                '新进程读回同一个群和原来的本机、远端成员。',
                row(page),
                async () => {
                  expect(guest.pid).not.toBe(pid)
                  expect(await pairing.connect(true)).toBe(environment)
                  await sidebar(page, remote.name)
                  return check()
                },
                ['M206/create/restart']
              )
              await next.check(
                edit,
                '仍只有原群，复核助手加入，原有两人身份不变。',
                row(page),
                async () => {
                  await row(page).click({ button: 'right' })
                  await page.getByRole('menuitem', { name: /管理成员|Manage members/i }).click()
                  const dialog = page
                    .getByRole('dialog')
                    .filter({ has: page.locator('#bot-group-name') })
                  await expect(dialog.locator('#bot-group-name')).toHaveValue(name)
                  const additional = dialog.getByRole('checkbox').filter({ hasText: extra.name })
                  await expect(additional).not.toBeChecked()
                  await additional.click()
                  await expect(additional).toBeChecked()
                  await dialog.getByRole('button', { name: /^(保存|Save)$/ }).click()
                  await expect(dialog).toBeHidden({ timeout: 30000 })
                  return check(true)
                },
                ['M206/create/edit']
              )
            } finally {
              await next.close()
            }
          } finally {
            try {
              if (id) {
                await guest.page.evaluate(
                  (groupId) =>
                    window.api.runtime.call({ method: 'bots.groups.delete', params: { groupId } }),
                  id
                )
                expect(await groups(guest.page)).toEqual([])
              }
            } finally {
              await pairing.revoke()
            }
          }
        })
      }
    )
  }
)
