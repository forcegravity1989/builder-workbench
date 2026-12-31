import { dirname } from 'node:path'
import {
  configureGroupProvider,
  verifyNewMember,
  send,
  reopen,
  withGroupProvider
} from './group-new-member'
import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { z } from 'zod'
import { BotGroupSchema } from '../../../../src/shared/bots/bot-group-record-schema'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { evidence } from '../../support/evidence'
import { fullDesktopPair } from '../../support/full-desktop-pair'
import { withLocalBots } from '../../support/local-bots'
import { withLocalDesktop } from '../../support/local-desktop'
import { pointNotes } from '../../support/point-notes'
import { test } from '../../support/read-only-pair'

const create = '乙从本机、甲和丙各选一位助手建群'
const initial = '甲另建两端群并留下历史，乙打开甲的群核对原成员'
const scope = '乙尝试加入只与乙配对的丙助手'
const save = '乙添加甲的另一位助手，甲重开原群核对成员和唯一历史'

async function rpc(page: Page, method: string, params?: Record<string, unknown>) {
  return page.evaluate(
    async ({ method, params }) => {
      const response = await window.api.runtime.call({ method, params })
      if (!response.ok) {
        throw new Error(`${method} ${response.error.code}`)
      }
      return response.result
    },
    { method, params }
  )
}

const groupSchema = BotGroupSchema.pick({
  id: true,
  name: true,
  hostId: true,
  revision: true,
  members: true,
  remoteMembers: true,
  replyMode: true
})
async function groups(page: Page) {
  return z.object({ groups: groupSchema.array() }).parse(await rpc(page, 'bots.groups.list')).groups
}

type Member = { id: string; name: string }
async function chat(page: Page, bot: Member) {
  const { sessionId } = z
    .object({ sessionId: z.string().min(1) })
    .parse(await rpc(page, 'bots.chat.open', { botId: bot.id }))
  expect(await rpc(page, 'bots.list')).toMatchObject({
    bots: expect.arrayContaining([
      expect.objectContaining({ id: bot.id, chatSessionId: sessionId })
    ])
  })
  return sessionId
}

function picker(page: Page) {
  const list = page.locator('[data-bot-sidebar-list]')
  const dialog = page.getByRole('dialog').filter({ has: page.locator('#bot-group-name') })
  const item = (bot: Member) => dialog.getByRole('checkbox').filter({ hasText: bot.name })
  const row = (host: string, id: string) => list.locator(`[data-bot-sidebar-entry="${host}/${id}"]`)
  const add = async (name: string, local: Member, others: Member[]) => {
    const expand = page.getByRole('button', { name: /展开 Bots|Expand Bots/i })
    await expect(list.or(expand).filter({ visible: true }).first()).toBeVisible()
    if (await expand.isVisible()) {
      await expand.click()
    }
    expect(await groups(page)).toEqual([])
    await page.getByRole('button', { name: /新建 bot 或群组|New bot or group/i }).click()
    await page.getByRole('menuitem', { name: /新建群组|New group/i }).click()
    await dialog.locator('#bot-group-name').fill(name)
    for (const bot of [local, ...others]) {
      await expect(item(bot)).toBeEnabled({ timeout: 30000 })
      await item(bot).click()
      await expect(item(bot)).toBeChecked()
    }
    await dialog.getByRole('button', { name: /^(创建|Create)$/ }).click()
    await expect(dialog).toBeHidden({ timeout: 30000 })
    const saved = await groups(page)
    expect(saved).toHaveLength(1)
    const [group] = saved
    expect(group).toMatchObject({ name, hostId: 'local', members: [{ botId: local.id }] })
    await expect(row('local', group.id)).toContainText(name, { timeout: 30000 })
    return group
  }
  return { list, dialog, item, row, add }
}

test.use({
  trace: 'off',
  desktopBins: async ({ projects }, provide) => {
    test.skip(
      process.platform !== 'win32' || process.env.MONICA_E2E_PAIRED !== '1',
      '单独指定本机三进程用例'
    )
    await withGroupProvider(dirname(projects.A), () => provide(undefined))
  }
})
test(
  'M206-03 · 两台配对主机的助手可同群，按建群主机范围增员后新成员可回复',
  {
    annotation: [
      ...pointNotes(
        'M206',
        { 'create/many': create },
        {
          M169: {
            'manage/initial': initial,
            'manage/scope': scope,
            'manage/save': [initial, save],
            'manage/send': [send, reopen]
          }
        }
      ),
      { type: '环境', description: '本机三进程' },
      {
        type: '场景',
        description: '甲乙双向配对，丙仅与乙配对。乙能建三端群，也能为甲的原群增员。'
      },
      {
        type: '前提',
        description:
          'Windows 三份隔离配置，Monica 关闭云连接，回环完全访问。无 Claude 授权或外部服务配置，使用 Orca 离线助手程序。'
      },
      {
        type: '范围',
        description:
          '三端建群核对两台主机身份，不推断只读许可。原历史由群接口写入，乙通过群窗口提及新增成员。迟到回执另复用既有规则检查。未验真实模型、重启或物理多机。'
      }
    ]
  },
  async ({ pair, projects }, info) => {
    const { host: a, guest: b } = pair
    await withLocalDesktop(info, async (c) => {
      info.setTimeout(480000)
      const root = dirname(projects.A)
      await configureGroupProvider(a.page, root)
      expect(new Set([a.pid, b.pid, c.pid]).size).toBe(3)
      expect(new Set([a.userDataDir, b.userDataDir, c.userDataDir]).size).toBe(3)
      const links: Awaited<ReturnType<typeof fullDesktopPair>>[] = []
      const link = async (host: typeof a, guest: typeof b, name: string) => {
        const connection = await fullDesktopPair({ host, guest }, name)
        links.push(connection)
        return connection.connect(false)
      }
      try {
        await withLocalBots(a.page, ['甲起草', '甲复核'], async ([a1, a2]) => {
          await withLocalBots(b.page, ['乙校对'], async ([b1]) => {
            await withLocalBots(c.page, ['丙排版'], async ([c1]) => {
              const chatA = await chat(a.page, a1)
              await chat(a.page, a2)
              const chatB = await chat(b.page, b1)
              const chatC = await chat(c.page, c1)
              const ab = await link(b, a, '乙服务')
              const ba = await link(a, b, '甲服务')
              const bc = await link(c, b, '丙服务')
              expect(ba).not.toBe(bc)
              for (const [desktop, ids] of [
                [a, [ab]],
                [b, [ba, bc]],
                [c, []]
              ] as const) {
                const current = await desktop.page.evaluate(async () =>
                  (await window.api.runtimeEnvironments.list()).map((e) => e.id)
                )
                expect(current.sort()).toEqual([...ids].sort())
              }
              const owner = picker(a.page)
              const viewer = picker(b.page)
              const proof = await evidence(b.page, info)
              const original = '甲乙原稿组'
              const groupRow = viewer.list.getByText(original, { exact: true })
              const remoteB = { botId: b1.id, environmentId: ab, chatSessionId: chatB }
              const messageId = randomUUID()
              const text = `原稿记录 ${messageId}`
              const history = async (groupId: string) => {
                const read = await rpc(a.page, 'bots.groups.read', { groupId })
                expect(read).toMatchObject({
                  group: { id: groupId },
                  messages: [{ id: messageId, groupId, text, author: { kind: 'owner' }, turns: [] }]
                })
              }
              const selected = async () => {
                await expect(viewer.item(a1)).toBeChecked()
                await expect(viewer.item(b1)).toBeChecked()
                await expect(viewer.item(a2)).toBeEnabled()
                await expect(viewer.item(a2)).not.toBeChecked()
                await expect(
                  viewer.dialog.locator('[role=checkbox][aria-checked=true]')
                ).toHaveCount(2)
              }
              let id = ''
              let ownId = ''
              try {
                await proof.check(
                  create,
                  '乙侧栏出现三端群，三个成员及远端会话逐一对应所选主机。',
                  viewer.list,
                  async () => {
                    const group = await viewer.add('三端协作组', b1, [a1, c1])
                    ownId = group.id
                    expect(group.remoteMembers).toHaveLength(2)
                    expect(group.remoteMembers).toEqual(
                      expect.arrayContaining([
                        expect.objectContaining({
                          environmentId: ba,
                          botId: a1.id,
                          chatSessionId: chatA
                        }),
                        expect.objectContaining({
                          environmentId: bc,
                          botId: c1.id,
                          chatSessionId: chatC
                        })
                      ])
                    )
                    return `乙群 ${group.id}，本机 1 名，甲、丙各 1 名。两个配对编号、助手编号和原会话均匹配。`
                  },
                  ['M206/create/many']
                )
                await proof.check(
                  initial,
                  '乙打开的是甲的原群，甲起草与乙校对已勾选，甲复核未选。',
                  viewer.dialog,
                  async () => {
                    const group = await owner.add(original, a1, [b1])
                    id = group.id
                    expect(group.remoteMembers).toMatchObject([remoteB])
                    // Address nobody. The owner post is persisted without invoking any provider.
                    await rpc(a.page, 'bots.groups.update', {
                      groupId: id,
                      revision: group.revision,
                      replyMode: { kind: 'mentions' }
                    })
                    const [ready] = await groups(a.page)
                    expect(ready).toMatchObject({ id, replyMode: { kind: 'mentions' } })
                    await rpc(a.page, 'bots.groups.send', {
                      groupId: id,
                      revision: ready.revision,
                      messageId,
                      text
                    })
                    await history(id)
                    await expect(viewer.row(`runtime:${encodeURIComponent(ba)}`, id)).toContainText(
                      original,
                      { timeout: 30000 }
                    )
                    await groupRow.click({ button: 'right' })
                    await b.page.getByRole('menuitem', { name: /管理成员|Manage members/i }).click()
                    await expect(viewer.dialog.locator('#bot-group-name')).toHaveValue(original)
                    await selected()
                    return `甲群 ${id}，唯一历史记录已读回。乙在该群看到甲起草、乙校对已选，甲复核可选。`
                  },
                  ['M169/manage/initial', 'M169/manage/save']
                )
                await proof.check(
                  scope,
                  '丙助手可见但不能加入，原因指向甲的配对范围，原两人仍勾选。',
                  viewer.dialog,
                  async () => {
                    const excluded = viewer.item(c1)
                    await expect(excluded).toBeVisible()
                    await expect(excluded).toBeDisabled()
                    await expect(excluded).toHaveAttribute(
                      'aria-describedby',
                      'bot-group-same-computer'
                    )
                    const reason = viewer.dialog.locator('#bot-group-same-computer')
                    await expect(reason).toBeVisible()
                    await expect(reason).toHaveText(
                      /仅可添加已与 .+ 配对的电脑上的 bots|Only bots on computers paired with .+ can be added to this group/i
                    )
                    await excluded.click({ force: true })
                    await expect(excluded).not.toBeChecked()
                    await selected()
                    return '丙排版在乙自己的群中可用，在甲群中禁用并说明配对限制，点击后仍只选中两位原成员。'
                  },
                  ['M169/manage/scope']
                )
                await viewer.item(a2).click()
                await expect(viewer.item(a2)).toBeChecked()
                await viewer.dialog.getByRole('button', { name: /^(保存|Save)$/ }).click()
                await expect(viewer.dialog).toBeHidden({ timeout: 30000 })
                const after = await evidence(a.page, info)
                try {
                  const room = a.page.locator(`[data-bot-group="${id}"]:visible`)
                  await after.check(
                    save,
                    '甲打开同一编号的群，成员恰为甲起草、甲复核和乙校对，原消息仍只有一条。',
                    room,
                    async () => {
                      await owner.list.getByText(original, { exact: true }).click()
                      await expect(room.getByText(text, { exact: true })).toHaveCount(1)
                      await expect(room.getByText(text, { exact: true })).toBeVisible()
                      const saved = await groups(a.page)
                      expect(saved).toHaveLength(1)
                      expect(saved[0]).toMatchObject({
                        id,
                        name: original,
                        remoteMembers: [remoteB]
                      })
                      expect(saved[0].members.map((m) => m.botId).sort()).toEqual(
                        [a1.id, a2.id].sort()
                      )
                      await history(id)
                      return `甲群 ${id} 保持原编号，甲新增 1 名，乙原会话不变，原消息 ${messageId} 在界面与主机均只有一条。`
                    },
                    ['M169/manage/save']
                  )
                } finally {
                  await after.close()
                }
                await verifyNewMember(
                  a.page,
                  b.page,
                  info,
                  root,
                  a2,
                  id,
                  ba,
                  groupRow,
                  viewer.row('local', ownId)
                )
              } finally {
                await proof.close()
                for (const [page, groupId] of [
                  [a.page, id],
                  [b.page, ownId]
                ] as const) {
                  if (groupId) {
                    await rpc(page, 'bots.groups.delete', { groupId })
                  }
                  expect(await groups(page)).toEqual([])
                }
              }
            })
          })
        })
      } finally {
        for (const connection of links.toReversed()) {
          await connection.revoke()
        }
      }
    })
  }
)
