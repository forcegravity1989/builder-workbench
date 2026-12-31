import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { z } from 'zod'
import { generateId } from '../../../../src/main/runtime/orchestration/db/generated-id'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { evidence } from '../../support/evidence'
import { withLocalBots } from '../../support/local-bots'
import { withLocalDesktop } from '../../support/local-desktop'
import { withMembers } from '../../support/permission-pair'
import { pointNotes } from '../../support/point-notes'
import { test } from '../../support/read-only-pair'

const feature = 'M527852586876898678815984845751'
const visible = '甲订阅主机通知，主人公开研发助手，甲核对名片和主人的记忆与活动读取边界'
const waiting = '乙查看名片，提交两个问题并核对待批回执，甲查看汇总并搜索主人的记忆和乙的任务词'
const withdrawn = '主人收回最后一张名片，在原连接核对到达的通知、空名单和待办'
const points = [`${feature}/card/private`, `${feature}/discovery/events`]

function client(page: Page, selector?: string) {
  const call = (method: string, params: Record<string, unknown> = {}) =>
    page.evaluate(
      ({ selector, method, params }) =>
        selector
          ? window.api.runtimeEnvironments.call({ selector, method, params })
          : window.api.runtime.call({ method, params }),
      { selector, method, params }
    )
  return {
    call,
    async read(method: string, params?: Record<string, unknown>) {
      const reply = await call(method, params)
      if (!reply.ok) {
        throw new Error(`${method} ${reply.error.code}`)
      }
      return reply.result
    }
  }
}

// Inspect the wire events, before a renderer cache can strip private fields.
async function observe(page: Page, selector: string) {
  const probe = await page.evaluateHandle(async (selector) => {
    let ready = false
    const events: unknown[] = []
    const errors: string[] = []
    const link = await window.api.runtimeEnvironments.subscribe(
      {
        selector,
        method: 'runtime.clientEvents.subscribe',
        params: {},
        timeoutMs: 30000
      },
      {
        onResponse(response) {
          if (!response.ok) {
            errors.push(response.error.code)
            return
          }
          const event = response.result
          if (!event || typeof event !== 'object' || !('type' in event)) {
            return
          }
          if (event.type === 'ready') {
            ready = true
          }
          if (event.type === 'botsChanged') {
            events.push(event)
          }
          if (event.type === 'end') {
            errors.push('ended')
          }
        },
        onError(error) {
          errors.push(error.code)
        },
        onClose() {
          errors.push('closed')
        }
      }
    )
    return { snapshot: () => ({ ready, events, errors }), close: () => link.unsubscribe() }
  }, selector)
  const snapshot = () => probe.evaluate((p) => p.snapshot())
  return {
    ready: () => expect.poll(async () => (await snapshot()).ready).toBe(true),
    count: async () => {
      const { events, errors } = await snapshot()
      expect(errors).toEqual([])
      for (const event of events) {
        expect(event).toEqual({ type: 'botsChanged' })
      }
      return events.length
    },
    close: () => probe.evaluate((p) => p.close())
  }
}

test.use({ trace: 'off' })
test(
  'M527852586876898678815984845751-07 · 同一主机的另一名只读成员看不到主人的记忆、活动和待批请求',
  {
    annotation: [
      ...pointNotes(feature, {
        'card/private': [visible, waiting],
        'card/own': waiting,
        'discovery/events': [visible, waiting, withdrawn]
      }),
      { type: '环境', description: '本机三进程' },
      {
        type: '前提',
        description:
          'Windows 三份隔离档案，两名不同只读成员通过回环连接同一主机。连接器只设置镜像偏好，无账号或外发。'
      },
      {
        type: '场景',
        description:
          '主人只公开研发助手。成员乙提交问题等待主人决定，成员甲查看名片、搜索及变更通知，直至主人收回。'
      },
      {
        type: '范围',
        description:
          '使用实际跨进程消息、原始事件订阅、审批列表和侧栏。未批准请求、运行模型、接入连接器或模拟迟到响应。'
      }
    ]
  },
  async ({ pair, projects }, info) => {
    await withLocalDesktop(info, async (peer) => {
      info.setTimeout(390000)
      await withMembers(
        pair,
        projects.A,
        async ({ first, second }) => {
          if (!second) {
            throw new Error('缺少第二名配对成员')
          }
          const page = pair.guest.page
          const owner = client(pair.host.page)
          const guest = client(page, first.target.environmentId)
          const sender = client(peer.page, second.target.environmentId)
          await withLocalBots(page, ['甲本机助手'], async () => {
            await withLocalBots(
              pair.host.page,
              ['研发白板', '私人记录'],
              async ([team, personal]) => {
                const botId = team.id
                const memory = `memory-${randomUUID()}`
                const subject = `review-${randomUUID()}`
                const chat = z
                  .object({ sessionId: z.string().min(1) })
                  .parse(await owner.read('bots.chat.open', { botId })).sessionId
                await owner.read('bots.memory.edit', { botId, text: memory })
                const proof = await evidence(page, info)
                const probe = await observe(page, first.target.environmentId)
                const list = page.locator('[data-bot-sidebar-list]')
                const row = list.locator(
                  `[data-bot-sidebar-entry="runtime:${encodeURIComponent(first.target.environmentId)}/${botId}"]`
                )
                const messages = [generateId('msg'), generateId('msg')]
                const secrets = [memory, subject, personal.id, personal.name, chat, ...messages]
                const clean = (value: unknown) => {
                  for (const marker of secrets) {
                    expect(JSON.stringify(value)).not.toContain(marker)
                  }
                }
                const verifyCard = async () => {
                  const result = await guest.read('bots.list')
                  expect(result).toEqual({
                    botsEnabled: true,
                    bots: [
                      expect.objectContaining({
                        id: botId,
                        name: team.name,
                        folderWorkspaceId: '',
                        chatSessionId: null,
                        slack: null,
                        github: null,
                        linear: null,
                        members: []
                      })
                    ]
                  })
                  const card = z
                    .object({ bots: z.array(z.record(z.string(), z.unknown())) })
                    .parse(result).bots[0]
                  for (const key of [
                    'slackMirror',
                    'telegramMirror',
                    'itemsSeen',
                    'itemActivityMarks',
                    'needsYou'
                  ]) {
                    expect(card).not.toHaveProperty(key)
                  }
                  clean(result)
                  const roster = await guest.read('bots.roster')
                  expect(roster).toMatchObject({
                    bots: [{ id: botId, name: team.name, specialty: null }]
                  })
                  clean(roster)
                  for (const method of ['bots.memory.history', 'bots.activity']) {
                    const denied = await guest.call(method, { botId })
                    expect(denied).toMatchObject({ ok: false, error: { code: 'forbidden' } })
                    expect(denied).not.toHaveProperty('result')
                    clean(denied)
                  }
                  expect(await guest.read('pairedServerAsks.list')).toEqual({ cards: [] })
                  expect(
                    JSON.stringify(await owner.read('bots.memory.history', { botId }))
                  ).toContain(memory)
                  expect(await owner.read('bots.activity', { botId })).toHaveProperty('activity')
                  expect(await owner.read('bots.list')).toMatchObject({
                    bots: expect.arrayContaining([
                      expect.objectContaining({
                        id: botId,
                        chatSessionId: chat,
                        slackMirror: true
                      }),
                      expect.objectContaining({ id: personal.id, name: personal.name })
                    ])
                  })
                }
                const update = (teamVisibility: 'team' | 'personal') =>
                  owner.read('bots.update', {
                    botId,
                    updates: { teamVisibility, slackMirror: true }
                  })
                try {
                  await probe.ready()
                  const expand = page.getByRole('button', { name: /展开 Bots|Expand Bots/i })
                  await expect(list.or(expand).filter({ visible: true }).first()).toBeVisible()
                  if (await expand.isVisible()) {
                    await expand.click()
                  }
                  await proof.check(
                    visible,
                    '主动通知只要求刷新。甲可见公开名片，读不到主人聊天、记忆历史、连接器偏好和活动。',
                    row,
                    async () => {
                      const before = await probe.count()
                      await update('team')
                      await expect.poll(probe.count, { timeout: 20000 }).toBeGreaterThan(before)
                      await expect(row).toContainText(team.name, { timeout: 20000 })
                      await expect(row).toContainText(/只读|read.only/i)
                      await expect(row.locator('button, a, [role="button"]')).toHaveCount(0)
                      await verifyCard()
                      return '主人能读回其记忆、聊天编号和镜像偏好。甲收到无标识的刷新通知，名单只有一张团队名片，记忆和活动请求均明确拒绝。'
                    },
                    points
                  )
                  const panel = page.locator('[data-bot-sidebar-search]:visible')
                  await proof.check(
                    waiting,
                    '乙看到公开名片和两份对应回执，主人读到乙的两个待办编号，甲的通知和名单不含数量或明细，搜索命中公开名称但查不到私有内容。',
                    panel,
                    async () => {
                      const before = await probe.count()
                      const directory = await sender.read('bots.list')
                      expect(directory).toMatchObject({
                        bots: [{ id: botId, name: team.name, chatSessionId: null }]
                      })
                      clean(directory)
                      for (const messageId of messages) {
                        const to = `bot:${botId}`
                        const response = await sender.read('orchestration.peerMailDeliver', {
                          messageId,
                          conversationId: generateId('peerconv'),
                          to,
                          type: 'question',
                          subject,
                          senderLabel: '成员乙'
                        })
                        expect(response).toMatchObject({
                          message: { id: messageId, to },
                          warnings: [{ code: 'recipient_delivery_held' }]
                        })
                      }
                      const held = async () => {
                        const { cards } = z
                          .object({
                            cards: z.array(
                              z.object({
                                botId: z.string(),
                                waitingMessageIds: z.array(z.string())
                              })
                            )
                          })
                          .parse(await owner.read('pairedServerAsks.list'))
                        expect(cards).toHaveLength(1)
                        expect(cards[0].botId).toBe(botId)
                        expect(cards[0].waitingMessageIds.toSorted()).toEqual(messages.toSorted())
                      }
                      await held()
                      await expect.poll(probe.count, { timeout: 20000 }).toBeGreaterThan(before)
                      await verifyCard()
                      await page.locator('[data-bot-sidebar-search-toggle]:visible').click()
                      const field = panel.locator('input[type=search]')
                      const result = panel.locator('[data-bot-search-result]')
                      for (const query of [memory, subject, personal.name]) {
                        await field.fill(team.name)
                        await expect(result).toHaveCount(1)
                        await expect(result).toContainText(team.name)
                        await field.fill(query)
                        await expect(result).toHaveCount(0)
                        await expect(
                          panel.locator(':scope > div:nth-child(2)').getByRole('button')
                        ).toBeVisible()
                      }
                      await held()
                      await probe.count()
                      return '乙读到公开名片，两份待批回执的编号和收件人均与其请求一致。主人连续两次读到相同的两个待批编号。甲没有待办、汇总或活动明细，公开名称可搜，三项私有测试词无结果。'
                    },
                    [...points, `${feature}/card/own`]
                  )
                  await panel.locator('input[type=search]').press('Escape')
                  await expect(panel).toHaveCount(0)
                  await proof.check(
                    withdrawn,
                    '收回后甲收到无标识刷新，主机清单和待办汇总均为空，本地助手保留。',
                    list,
                    async () => {
                      const before = await probe.count()
                      await update('personal')
                      await expect.poll(probe.count, { timeout: 20000 }).toBeGreaterThan(before)
                      await expect(row).toHaveCount(0, { timeout: 20000 })
                      await expect(list).toContainText('甲本机助手')
                      expect(await guest.read('bots.list')).toEqual({ botsEnabled: true, bots: [] })
                      expect(await guest.read('bots.roster')).toEqual({ bots: [] })
                      expect(await guest.read('pairedServerAsks.list')).toEqual({ cards: [] })
                      expect(await owner.read('pairedServerAsks.list')).toEqual({ cards: [] })
                      expect(
                        JSON.stringify(await owner.read('bots.memory.history', { botId }))
                      ).toContain(memory)
                      const count = await probe.count()
                      return `全程 ${count} 条助手事件均只含类型。收回后甲的远端名单和待办为空，主人仍有原记忆，原来的两条待办已撤销。`
                    },
                    [`${feature}/discovery/events`]
                  )
                } finally {
                  await probe.close().finally(() => proof.close())
                }
              }
            )
          })
        },
        peer
      )
    })
  }
)
