import { dirname } from 'node:path'
import { withGroupProvider } from './group-new-member'
import { chat, mention, history, verifyRoom } from './group-paired-replies'
import { z } from 'zod'
import type { Page } from '@playwright/test'
import { BotGroupSchema } from '../../../../src/shared/bots/bot-group-record-schema'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { evidence } from '../../support/evidence'
import { fullDesktopPair } from '../../support/full-desktop-pair'
import { chooseBotHost, withLocalBots } from '../../support/local-bots'
import { pointNotes } from '../../support/point-notes'
import { test } from '../../support/read-only-pair'

const create = '在本机新建群组，选择本机助手和配对主机助手'
const restart = '重启建群桌面，重新连接原主机'
const edit = '在群组菜单管理成员，追加本机复核助手'
const name = '跨主机核对组'
const remoteHost = '协作主机乙'
const compare = '在助手侧栏对照群和校对助手的主机名'
const remoteOnly = '只看协作主机乙，核对校对助手和本机的群'
const restore = '切回所有主机，重新核对原群'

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
      ...pointNotes(
        'M206',
        {
          'create/one': create,
          'create/restart': [create, restart],
          'create/edit': [create, edit]
        },
        { M123: { 'hosts/group': compare, 'hosts/filter': [compare, remoteOnly, restore] } }
      ),
      { type: '环境', description: '本机双进程' },
      {
        type: '场景',
        description: '建群时加入另一台电脑的助手，重启后追加成员，按主机筛选群和助手。'
      },
      {
        type: '前提',
        description:
          '两份空白 Windows 配置，仅回环配对，助手延后问候。协作机先打开一次校对助手的空白会话，不发送消息。'
      },
      {
        type: '范围',
        description:
          '只验本机群和一台配对主机的普通助手。未验共享给我的助手、别名、物理双机或消息转发。'
      }
    ]
  },
  async ({ pair }, info) => {
    const { guest, host } = pair
    await withLocalBots(
      () => guest.page,
      ['本机起草助手', '本机复核助手'],
      async ([local, extra]) => {
        await withLocalBots(host.page, ['远端校对助手'], async ([remote]) => {
          // Group membership on another host requires an existing chat identity.
          const home = await host.page.evaluate(async (botId) => {
            const created = await window.api.runtime.call({
              method: 'bots.chat.open',
              params: { botId }
            })
            if (!created.ok) {
              throw new Error('远端助手尚未建立会话')
            }
            const list = await window.api.runtime.call({ method: 'bots.list' })
            if (!list.ok) {
              throw new Error('无法读取远端助手清单')
            }
            return { open: created.result, list: list.result }
          }, remote.id)
          const { sessionId } = z.object({ sessionId: z.string().min(1) }).parse(home.open)
          expect(home.list).toMatchObject({
            bots: expect.arrayContaining([
              expect.objectContaining({ id: remote.id, chatSessionId: sessionId })
            ])
          })
          const pairing = await fullDesktopPair(pair, remoteHost)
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
              const bots = page.locator('[data-bot-sidebar-list]')
              const groupRow = bots.locator(`[data-bot-sidebar-entry="local/${id}"]`)
              const remoteRow = bots.locator(
                `[data-bot-sidebar-entry="runtime:${encodeURIComponent(environment)}/${remote.id}"]`
              )
              const verifyHosts = async () => {
                for (const bot of [local, extra]) {
                  await expect(
                    bots
                      .locator(`[data-bot-sidebar-entry="local/${bot.id}"]`)
                      .getByText(bot.name, { exact: true })
                  ).toBeVisible()
                }
                const machine = groupRow.getByText(/^(本地 Windows|Local Windows)$/i)
                await expect(groupRow.getByText(name, { exact: true })).toBeVisible()
                await expect(machine).toBeVisible()
                await expect(remoteRow.getByText(remote.name, { exact: true })).toBeVisible()
                await expect(remoteRow.getByText(remoteHost, { exact: true })).toBeVisible()
                return `「${name}」属于${await machine.innerText()}，「${remote.name}」属于${remoteHost}。`
              }
              await next.check(
                compare,
                '群里虽然有远端助手，群仍标为本机，校对助手标为协作主机乙。',
                bots,
                verifyHosts,
                ['M123/hosts/group', 'M123/hosts/filter']
              )
              await next.check(
                remoteOnly,
                '校对助手仍在，本机的群和两位本机助手都不显示。',
                bots,
                async () => {
                  await chooseBotHost(page, remoteHost)
                  await expect(remoteRow.getByText(remote.name, { exact: true })).toBeVisible()
                  await expect(bots.locator('[data-bot-sidebar-entry^="local/"]')).toHaveCount(0)
                  await expect(row(page)).toHaveCount(0)
                  return `列表保留「${remote.name}」，本机条目为 0 个。`
                },
                ['M123/hosts/filter']
              )
              await next.check(
                restore,
                '同一个群和两位本机助手重新出现，校对助手仍在原主机。',
                bots,
                async () => {
                  await chooseBotHost(page, null)
                  return `${await verifyHosts()} ${await check(true)}`
                },
                ['M123/hosts/filter']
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

test.describe('只读群的问答与收回', () => {
  test.use({
    desktopBins: async ({ projects }, provide) => {
      test.skip(
        process.platform !== 'win32' || process.env.MONICA_E2E_PAIRED !== '1',
        '仅限单独指定的 Windows 本机双进程'
      )
      await withGroupProvider(dirname(projects.A), () => provide(undefined))
    }
  })
  test(
    'M206-04 · 起草收回后旧提及被拒，校对可回复，两端重启仍见原群历史',
    {
      annotation: [
        ...pointNotes('M206', {
          'membership/chat': chat,
          'membership/mention': mention,
          'membership/history': history
        }),
        { type: '环境', description: '本机双进程' },
        {
          type: '场景',
          description:
            '只读配对群中先提及起草，保留第二条草稿。收回起草后发送草稿，再提及校对，重启两端。'
        },
        {
          type: '前提',
          description:
            'Windows 两份隔离配置，仅回环配对。无 Claude 凭据，使用 Orca 离线助手程序。主机逐条批准有效请求。'
        },
        {
          type: '范围',
          description:
            '群窗口实际发送，核对两端聊天、待办、收件和回复。离线助手生成固定文本，由主机桌面按原请求调用回复接口。未验模型自主调用、外部服务或物理双机。'
        }
      ]
    },
    async ({ pair, projects }, info) => verifyRoom(pair, info, dirname(projects.A), projects.A)
  )
})
