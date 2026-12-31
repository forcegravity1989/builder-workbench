import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { Page, TestInfo } from '@playwright/test'
import { BotGroupSchema } from '../../../../src/shared/bots/bot-group-record-schema'
import { BotGroupMessageSchema } from '../../../../src/shared/bots/bot-group-schema'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { selectPairedRuntimeEnvironment } from '../../../e2e/app-fixtures/paired-client-runtime-environment'
import { evidence } from '../../support/evidence'
import { withLocalBots } from '../../support/local-bots'
import { prepare, hostName, type Pair } from '../../support/read-only-pair'
import { handleStatusNotice } from '../../support/status-notice'
import { configureGroupProvider } from './group-new-member'

export const chat = '在只读配对群提及起草，核对独立收件聊天和原群回复'
export const mention = '发出收回前的旧提及，再从新候选中选校对并核对两端收件'
export const history = '重启两端桌面，重开原群和两位助手的原接收会话'
const name = '只读稿件复核'
type Member = { id: string; name: string }
async function rpc(page: Page, method: string, params: Record<string, unknown> = {}) {
  return page.evaluate(
    async ({ method, params }) => {
      const result = await window.api.runtime.call({ method, params })
      if (!result.ok) {
        throw new Error(`${method} ${result.error.code}`)
      }
      return result.result
    },
    { method, params }
  )
}
const list = (page: Page) => page.locator('[data-bot-sidebar-list]')
async function openList(page: Page) {
  const expand = page.getByRole('button', { name: /展开 Bots|Expand Bots/i })
  await expect(list(page).or(expand).filter({ visible: true }).first()).toBeVisible()
  if (await expand.isVisible()) {
    await expand.click()
  }
}
async function createRoom(page: Page, members: Member[]) {
  await openList(page)
  await expect(list(page).getByText(members[1].name, { exact: true })).toBeVisible({
    timeout: 30000
  })
  await page.getByRole('button', { name: /新建 bot 或群组|New bot or group/i }).click()
  await page.getByRole('menuitem', { name: /新建群组|New group/i }).click()
  const dialog = page.getByRole('dialog').filter({ has: page.locator('#bot-group-name') })
  await dialog.locator('#bot-group-name').fill(name)
  for (const bot of members) {
    const option = dialog.getByRole('checkbox').filter({ hasText: bot.name })
    await option.click()
    await expect(option).toBeChecked()
  }
  await dialog.getByRole('button', { name: /^(创建|Create)$/ }).click()
  await expect(dialog).toBeHidden({ timeout: 30000 })
  const { groups } = z
    .object({ groups: BotGroupSchema.array() })
    .parse(await rpc(page, 'bots.groups.list'))
  expect(groups).toHaveLength(1)
  return groups[0].id
}

const roomSchema = z.object({ group: BotGroupSchema, messages: BotGroupMessageSchema.array() })
const inboxSchema = z.object({
  messages: z.array(z.object({ id: z.string(), to_handle: z.string() }))
})
async function chats(page: Page, botId: string) {
  const result = await rpc(page, 'bots.chats', { botId, all: true })
  return z
    .object({ chats: z.array(z.object({ id: z.string(), home: z.boolean() })) })
    .parse(result)
    .chats.sort((a, b) => a.id.localeCompare(b.id))
}
async function transcript(page: Page, sessionId: string) {
  const state = await rpc(page, 'agentSession.history', { sessionId, direction: 'tail', limit: 60 })
  const record = z
    .object({
      ok: z.literal(true),
      page: z.object({
        sessionId: z.literal(sessionId),
        items: z.array(z.object({ body: z.unknown() }))
      })
    })
    .parse(state).page
  return record.items.map((i) => i.body)
}

async function exercise(
  pair: Pair,
  info: TestInfo,
  groupId: string,
  environmentId: string,
  members: Member[],
  homes: string[]
) {
  const { host, guest } = pair
  const [writer, review] = members
  const page = guest.page
  const room = () => guest.page.locator(`[data-bot-group="${groupId}"]:visible`)
  const open = async () => {
    await openList(guest.page)
    await list(guest.page).locator(`[data-bot-sidebar-entry="local/${groupId}"]`).click()
    await expect(room().getByRole('textbox')).toBeVisible({ timeout: 30000 })
  }
  const read = async () => {
    const raw = await rpc(guest.page, 'bots.groups.read', { groupId })
    for (const home of homes) {
      expect(JSON.stringify(raw)).not.toContain(home)
    }
    const { group, messages } = roomSchema.parse(raw)
    expect(group).toMatchObject({ id: groupId, name })
    expect(group.remoteMembers).toHaveLength(2)
    for (const bot of members) {
      expect(group.remoteMembers).toContainEqual(
        expect.objectContaining({ environmentId, botId: bot.id, chatSessionId: 'new' })
      )
    }
    return messages
  }
  const inbox = async () =>
    inboxSchema.parse(await rpc(host.page, 'orchestration.inbox', { limit: 100 })).messages
  const cards = async () =>
    z
      .object({
        cards: z.array(z.object({ botId: z.string(), waitingMessageIds: z.string().array() }))
      })
      .parse(await rpc(host.page, 'pairedServerAsks.list')).cards
  const option = (bot: Member) =>
    page
      .locator('[role=listbox][data-focus-behavior="composer-suggestions"]:visible')
      .getByRole('option')
      .filter({ hasText: bot.name })
  const draft = async (bot: Member, revoked = false) => {
    const marker = randomUUID()
    await room().getByRole('textbox').click()
    await page.keyboard.type('@')
    await expect(option(bot)).toBeVisible()
    if (revoked) {
      await expect(option(writer)).toHaveCount(0)
    }
    await option(bot).click()
    await page.keyboard.insertText(` ${marker}`)
    return marker
  }
  const send = async (bot: Member, marker: string, state: 'sent' | 'failed') => {
    await room()
      .getByRole('button', { name: /^(发送|Send)$/i })
      .click()
    const match = async () => (await read()).filter((post) => post.text.includes(marker))
    await expect
      .poll(match, { timeout: 45000 })
      .toMatchObject([
        { groupId, turns: [], remoteAsks: [{ botId: bot.id, environmentId, state }] }
      ])
    const [post] = await match()
    expect(post.text).toContain(`@${bot.name}`)
    return post.remoteAsks![0].requestId
  }
  const received = async (bot: Member, id: string, sessionId: string, marker: string) => {
    expect((await inbox()).filter((m) => m.id === id)).toEqual([
      { id, to_handle: `orca_session_id:${sessionId}` }
    ])
    expect(await chats(host.page, bot.id)).toEqual(
      expect.arrayContaining([
        { id: homes[members.indexOf(bot)], home: true },
        { id: sessionId, home: false }
      ])
    )
    const rows = await transcript(host.page, sessionId)
    expect(JSON.stringify(rows)).toContain(id)
    expect(JSON.stringify(rows)).toContain(marker)
    const response = rows.flatMap((body) => {
      const row = z
        .object({ role: z.literal('assistant'), blocks: z.array(z.unknown()) })
        .safeParse(body)
      if (!row.success) {
        return []
      }
      return row.data.blocks.flatMap((block) => {
        const match = z.object({ type: z.literal('text'), text: z.string() }).safeParse(block)
        return match.success ? [match.data.text] : []
      })
    })
    expect(response).toContain('Stub reply.')
    return response.find((text) => text === 'Stub reply.')!
  }
  const answer = async (bot: Member, marker: string) => {
    const id = await send(bot, marker, 'sent')
    await expect
      .poll(cards, { timeout: 30000 })
      .toEqual([{ botId: bot.id, waitingMessageIds: [id] }])
    expect(
      await rpc(host.page, 'pairedServerAsks.decide', { messageId: id, decision: 'once' })
    ).toMatchObject({ decided: true })
    const find = async () => (await inbox()).find((m) => m.id === id)
    await expect
      .poll(find, { timeout: 30000 })
      .toMatchObject({ to_handle: expect.stringMatching(/^orca_session_id:.+/) })
    const sessionId = (await find())!.to_handle.slice('orca_session_id:'.length)
    expect(homes).not.toContain(sessionId)
    await expect(async () => {
      await received(bot, id, sessionId, marker)
    }).toPass({ timeout: 60000 })
    const body = await received(bot, id, sessionId, marker)
    // The offline provider returns text but does not execute tools. Use the desktop reply command on that exact incoming request.
    await rpc(host.page, 'orchestration.reply', { id, body })
    await expect
      .poll(
        async () =>
          (await read()).flatMap((m) => m.remoteAsks ?? []).find((a) => a.requestId === id)?.reply,
        { timeout: 45000 }
      )
      .toEqual({ kind: 'answer', text: body })
    await expect(
      room().locator(`[data-group-remote-ask="${id}"]`).getByText(body, { exact: true })
    ).toBeVisible({ timeout: 30000 })
    return { id, sessionId, marker }
  }
  const answers = () => room().getByText('Stub reply.', { exact: true })
  await open()
  const proof = await evidence(page, info)
  const deliveries: { id: string; sessionId: string; marker: string }[] = []
  let rejected = ''
  try {
    await proof.check(
      chat,
      '起草在独立会话收到，原群只显示一份回复，不含主人主聊天编号。',
      room(),
      async () => {
        deliveries.push(await answer(writer, await draft(writer)))
        await expect(answers()).toHaveCount(1, { timeout: 30000 })
        return '起草的请求、独立会话和原群答复按编号一致。主人主聊天未被用作收件地址。'
      },
      ['M206/membership/chat']
    )
    await proof.check(
      mention,
      '旧提及被拒，起草无新增收件或回合。新候选只有校对可代表乙，校对收到新问题并回复。',
      room(),
      async () => {
        const stale = await draft(writer)
        const before = await chats(host.page, writer.id)
        const old = await transcript(host.page, deliveries[0].sessionId)
        const main = await transcript(host.page, homes[0])
        await rpc(host.page, 'bots.update', {
          botId: writer.id,
          updates: { teamVisibility: 'personal' }
        })
        await expect(list(page).getByText(writer.name, { exact: true })).toHaveCount(0, {
          timeout: 30000
        })
        await expect(list(page).getByText(review.name, { exact: true })).toBeVisible()
        rejected = await send(writer, stale, 'failed')
        expect(await cards()).toEqual([])
        deliveries.push(await answer(review, await draft(review, true)))
        await expect(answers()).toHaveCount(2, { timeout: 30000 })
        expect((await inbox()).some((m) => m.id === rejected)).toBe(false)
        expect(await cards()).toEqual([])
        expect(await chats(host.page, writer.id)).toEqual(before)
        expect(await transcript(host.page, deliveries[0].sessionId)).toEqual(old)
        expect(await transcript(host.page, homes[0])).toEqual(main)
        return '起草旧提及投递失败，乙无该请求、待办和新增聊天，原接收会话未变。校对独立收件并回传第二份答复。'
      },
      ['M206/membership/mention']
    )
  } finally {
    await proof.close()
  }
  const saved = await read()
  const pids = [guest.pid, host.pid]
  await guest.restart(async () => {
    await host.restart()
    await handleStatusNotice(host.page)
  })
  expect(guest.pid).not.toBe(pids[0])
  expect(host.pid).not.toBe(pids[1])
  await handleStatusNotice(guest.page)
  expect(
    await selectPairedRuntimeEnvironment(guest.page, {
      name: hostName,
      pairingUrl: '',
      reusedProfile: true
    })
  ).toBe(environmentId)
  await open()
  const after = await evidence(guest.page, info)
  try {
    await after.check(
      history,
      '原群三条消息及两份回复均保留，乙两位助手的主聊天、收件会话和可见范围不变。',
      room(),
      async () => {
        expect(saved).toHaveLength(3)
        expect(await read()).toEqual(saved)
        await expect(answers()).toHaveCount(2, { timeout: 30000 })
        for (const [i, bot] of members.entries()) {
          await expect(
            room().locator(`[data-group-remote-ask="${deliveries[i].id}"]`)
          ).toContainText('Stub reply.')
          await received(bot, deliveries[i].id, deliveries[i].sessionId, deliveries[i].marker)
          expect(await rpc(host.page, 'bots.list')).toMatchObject({
            bots: expect.arrayContaining([
              expect.objectContaining({
                id: bot.id,
                chatSessionId: homes[i],
                teamVisibility: i ? 'team' : 'personal'
              })
            ])
          })
        }
        expect((await inbox()).some((m) => m.id === rejected)).toBe(false)
        expect(await cards()).toEqual([])
        return '两端进程已更换，群编号和三条消息逐条一致。原回复仍可见，两位助手的主聊天、独立收件和答复均已读回。'
      },
      ['M206/membership/history']
    )
  } finally {
    await after.close()
  }
}

export async function verifyRoom(pair: Pair, info: TestInfo, root: string, project: string) {
  const { guest, host } = pair
  info.setTimeout(420000)
  for (const desktop of [guest, host]) {
    await handleStatusNotice(desktop.page)
    await configureGroupProvider(desktop.page, root)
  }
  await withLocalBots(
    () => guest.page,
    ['本机整理'],
    async ([local]) => {
      await withLocalBots(
        () => host.page,
        ['远端起草', '远端校对'],
        async (members) => {
          const homes: string[] = []
          for (const bot of members) {
            homes.push(
              z
                .object({ sessionId: z.string().min(1) })
                .parse(await rpc(host.page, 'bots.chat.open', { botId: bot.id })).sessionId
            )
            await rpc(host.page, 'bots.update', {
              botId: bot.id,
              updates: { teamVisibility: 'team' }
            })
          }
          const target = await prepare(pair, project)
          let groupId = ''
          try {
            groupId = await createRoom(guest.page, [local, ...members])
            await exercise(pair, info, groupId, target.environmentId, members, homes)
          } finally {
            try {
              if (groupId) {
                await rpc(guest.page, 'bots.groups.delete', { groupId })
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
