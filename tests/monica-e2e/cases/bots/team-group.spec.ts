import { z } from 'zod'
import type { Page } from '@playwright/test'
import { BotGroupSchema } from '../../../../src/shared/bots/bot-group-record-schema'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { selectPairedRuntimeEnvironment } from '../../../e2e/app-fixtures/paired-client-runtime-environment'
import { checkAvatars } from '../../support/bot-team-avatars'
import { expose, persisted, shareTeamBot } from '../../support/bot-team-visibility'
import { evidence } from '../../support/evidence'
import { chooseBotHost, withLocalBots } from '../../support/local-bots'
import { pointNotes } from '../../support/point-notes'
import { hostName, prepare, test } from '../../support/read-only-pair'
import { handleStatusNotice } from '../../support/status-notice'

const avatar = '主机更新校对头像，访客按标识分别读取校对和私人笔记头像及版本'
const view = '在本机侧栏切到只读主机，核对公开和个人助手'
const create = '切回全部主机，在新建群组中选择本机和两名团队助手'
const revoke = '主机收回起草助手，访客不重开窗口检查原侧栏'
const edit = '主机收回起草助手后，重新连接并打开原群的管理成员'
const group = '只读协作组'
const visibility = 'M527852586876898678815984845751'

async function directory(page: Page) {
  const result = await page.evaluate(async () => {
    const response = await window.api.runtime.call({ method: 'bots.list' })
    if (!response.ok) {
      throw new Error('未取得主机助手名单')
    }
    return response.result
  })
  return z
    .object({
      bots: z.array(
        z.object({
          id: z.string(),
          teamVisibility: z.enum(['personal', 'team']).optional().default('personal')
        })
      )
    })
    .parse(result).bots
}

async function setTeam(page: Page, id: string, team: boolean) {
  const value = team ? 'team' : 'personal'
  const saved = await page.evaluate(
    async ({ botId, teamVisibility }) => {
      const response = await window.api.runtime.call({
        method: 'bots.update',
        params: { botId, updates: { teamVisibility } }
      })
      return response.ok
    },
    { botId: id, teamVisibility: value }
  )
  expect(saved).toBe(true)
  expect((await directory(page)).find((b) => b.id === id)?.teamVisibility).toBe(value)
}

async function listOn(page: Page) {
  const list = page.locator('[data-bot-sidebar-list]')
  const expand = page.getByRole('button', { name: /展开 Bots|Expand Bots/i })
  await expect(list.or(expand).filter({ visible: true }).first()).toBeVisible()
  if (await expand.isVisible()) {
    await expand.click()
  }
  return list
}

test.use({ trace: 'off' })
test(
  'M206-02 · 只读建群只可邀请团队助手，重连后原群不补回已收回成员',
  {
    annotation: [
      ...pointNotes(
        'M206',
        {
          'membership/create': create,
          'membership/edit': [create, edit]
        },
        {
          [visibility]: {
            'discovery/sidebar': [view, revoke, edit],
            'visibility/create': view,
            'visibility/save': [expose, persisted],
            'card/avatar': avatar,
            'card/groups': create
          }
        }
      ),
      { type: '环境', description: '本机双进程' },
      { type: '场景', description: '查看只读主机名单，建群后收回其中一位，再管理原群。' },
      { type: '前提', description: 'Windows 回环配对，主机新建三位助手，仅公开起草和校对。' },
      {
        type: '范围',
        description:
          '核对默认范围、保存和重启、侧栏、头像接口、建群和重连后管理成员。未发送消息，未验迟到名单、旧提及、历史或物理双机。'
      }
    ]
  },
  async ({ pair, projects }, info) => {
    const { host, guest } = pair
    await withLocalBots(
      () => guest.page,
      ['本机复核'],
      async ([local]) => {
        await withLocalBots(
          () => host.page,
          ['远端起草', '远端校对', '私人笔记'],
          async (bots) => {
            const [draft, review, personal] = bots
            const original = await directory(host.page)
            await shareTeamBot(host, draft, info, `${visibility}/visibility/save`)
            expect(
              (await directory(host.page)).find((b) => b.id === draft.id)?.teamVisibility
            ).toBe('team')
            await setTeam(host.page, review.id, true)
            const page = guest.page
            const target = await prepare(pair, projects.A)
            let ownerGroupId = ''
            let groupId = ''
            try {
              const list = await listOn(page)
              const row = (name: string) => list.getByText(name, { exact: true })
              const proof = await evidence(page, info)
              try {
                await proof.check(
                  view,
                  '主机新助手均默认个人。公开两位后，全部主机和只读主机筛选均不列私人笔记。',
                  list,
                  async () => {
                    for (const bot of bots) {
                      expect(original.find((b) => b.id === bot.id)?.teamVisibility).toBe('personal')
                    }
                    for (const filtered of [false, true]) {
                      if (filtered) {
                        await chooseBotHost(page, hostName)
                      }
                      await expect(row(review.name)).toBeVisible({ timeout: 30000 })
                      await expect(row(draft.name)).toBeVisible()
                      await expect(row(personal.name)).toHaveCount(0)
                      await expect(row(local.name)).toHaveCount(filtered ? 0 : 1)
                    }
                    return '三名新助手默认个人。只读主机筛选仅见远端起草和校对，本机复核已被筛掉。'
                  },
                  [`${visibility}/visibility/create`, `${visibility}/discovery/sidebar`]
                )
                await proof.check(
                  avatar,
                  '校对的当前图片与主人一致，私人图片和头像版本均不可读。',
                  row(review.name),
                  () => checkAvatars(pair, target.environmentId, review.id, personal.id),
                  [`${visibility}/card/avatar`]
                )
                await proof.check(
                  create,
                  '可选择本机复核、远端起草和校对，没有私人笔记。本机群成员正确，无法列出或按编号读主机内部群。',
                  row(group),
                  async () => {
                    const ownerGroup = await host.page.evaluate(
                      async (botIds) => {
                        const result = await window.api.runtime.call({
                          method: 'bots.groups.create',
                          params: { name: '主机内部讨论', botIds }
                        })
                        if (!result.ok) {
                          throw new Error(result.error.code)
                        }
                        return result.result
                      },
                      [review.id, personal.id]
                    )
                    ownerGroupId = z.object({ group: BotGroupSchema }).parse(ownerGroup).group.id
                    const ownerGroups = await host.page.evaluate(async () =>
                      window.api.runtime.call({ method: 'bots.groups.list' })
                    )
                    expect(ownerGroups).toMatchObject({
                      ok: true,
                      result: { groups: [{ id: ownerGroupId, name: '主机内部讨论' }] }
                    })
                    const remote = await page.evaluate(
                      async ({ selector, groupId }) => {
                        const list = await window.api.runtimeEnvironments.call({
                          selector,
                          method: 'bots.groups.list',
                          params: {}
                        })
                        const read = await window.api.runtimeEnvironments.call({
                          selector,
                          method: 'bots.groups.read',
                          params: { groupId }
                        })
                        return { list, read }
                      },
                      { selector: target.environmentId, groupId: ownerGroupId }
                    )
                    expect(remote.list).toMatchObject({ ok: true, result: { groups: [] } })
                    expect(remote.read).toMatchObject({ ok: false, error: { code: 'forbidden' } })
                    expect(remote.read).not.toHaveProperty('result')
                    expect(JSON.stringify(remote)).not.toContain('主机内部讨论')
                    await expect(row('主机内部讨论')).toHaveCount(0)
                    await chooseBotHost(page, null)
                    await page
                      .getByRole('button', { name: /新建 bot 或群组|New bot or group/i })
                      .click()
                    await page.getByRole('menuitem', { name: /新建群组|New group/i }).click()
                    const dialog = page
                      .getByRole('dialog')
                      .filter({ has: page.locator('#bot-group-name') })
                    await dialog.locator('#bot-group-name').fill(group)
                    const option = (name: string) =>
                      dialog.getByRole('checkbox').filter({ hasText: name })
                    for (const bot of [local, draft, review]) {
                      await option(bot.name).click()
                      await expect(option(bot.name)).toBeChecked()
                    }
                    await expect(option(personal.name)).toHaveCount(0)
                    await dialog.getByRole('button', { name: /^(创建|Create)$/ }).click()
                    await expect(dialog).toBeHidden({ timeout: 30000 })
                    await expect(row(group)).toBeVisible()
                    const saved = await page.evaluate(async () => {
                      const response = await window.api.runtime.call({ method: 'bots.groups.list' })
                      if (!response.ok) {
                        throw new Error('无法读取本机群组')
                      }
                      return response.result
                    })
                    const { groups } = z.object({ groups: z.array(BotGroupSchema) }).parse(saved)
                    expect(groups).toHaveLength(1)
                    groupId = groups[0].id
                    expect(groups[0].name).toBe(group)
                    expect(groups[0].members.map((m) => m.botId)).toEqual([local.id])
                    expect(groups[0].remoteMembers).toHaveLength(2)
                    for (const bot of [draft, review]) {
                      expect(groups[0].remoteMembers).toContainEqual(
                        expect.objectContaining({
                          environmentId: target.environmentId,
                          botId: bot.id
                        })
                      )
                    }
                    return '本机群中有本机复核和同一只读主机的两名指定助手，私人笔记没有加入。主机有一个内部群，访客列表为空且读群被拒。'
                  },
                  ['M206/membership/create', 'M206/membership/edit', `${visibility}/card/groups`]
                )
                await proof.check(
                  revoke,
                  '原窗口移除起草，仍有校对和本机群。',
                  list,
                  async () => {
                    await expect(row(draft.name)).toBeVisible()
                    await setTeam(host.page, draft.id, false)
                    await expect(row(draft.name)).toHaveCount(0, { timeout: 30000 })
                    await expect(row(review.name)).toBeVisible()
                    await expect(row(group)).toBeVisible()
                    return '原窗口已移除起草，校对和原群仍在。'
                  },
                  [`${visibility}/discovery/sidebar`]
                )
              } finally {
                await proof.close()
              }
              const next = await guest.restart()
              await handleStatusNotice(next)
              expect(
                await selectPairedRuntimeEnvironment(next, {
                  name: hostName,
                  pairingUrl: '',
                  reusedProfile: true
                })
              ).toBe(target.environmentId)
              const after = await evidence(next, info)
              const dialog = next
                .getByRole('dialog')
                .filter({ has: next.locator('#bot-group-name') })
              try {
                await after.check(
                  edit,
                  '原群管理成员仍有已选的校对，起草和私人笔记均不在候选中。',
                  dialog,
                  async () => {
                    const current = await listOn(next)
                    await expect(current.getByText(review.name, { exact: true })).toBeVisible({
                      timeout: 30000
                    })
                    await expect(current.getByText(draft.name, { exact: true })).toHaveCount(0)
                    await current
                      .locator(`[data-bot-sidebar-entry="local/${groupId}"]`)
                      .click({ button: 'right' })
                    await next.getByRole('menuitem', { name: /管理成员|Manage members/i }).click()
                    await expect(dialog.locator('#bot-group-name')).toHaveValue(group)
                    const options = dialog.getByRole('checkbox')
                    await expect(options.filter({ hasText: review.name })).toBeChecked()
                    for (const bot of [draft, personal]) {
                      await expect(options.filter({ hasText: bot.name })).toHaveCount(0)
                    }
                    return '重连原主机后打开同一群，校对仍被选中，已收回和从未公开的助手均无选项。'
                  },
                  ['M206/membership/edit', `${visibility}/discovery/sidebar`]
                )
              } finally {
                await after.close()
              }
            } finally {
              try {
                if (ownerGroupId) {
                  expect(
                    await host.page.evaluate(async (groupId) => {
                      const result = await window.api.runtime.call({
                        method: 'bots.groups.delete',
                        params: { groupId }
                      })
                      return result.ok
                    }, ownerGroupId)
                  ).toBe(true)
                }
                if (groupId) {
                  expect(
                    await guest.page.evaluate(async (id) => {
                      const result = await window.api.runtime.call({
                        method: 'bots.groups.delete',
                        params: { groupId: id }
                      })
                      return result.ok
                    }, groupId)
                  ).toBe(true)
                }
              } finally {
                await host.page.evaluate(
                  (deviceId) => window.api.mobile.revokeRuntimeAccess({ deviceId }),
                  target.deviceId
                )
              }
            }
          }
        )
      }
    )
  }
)
