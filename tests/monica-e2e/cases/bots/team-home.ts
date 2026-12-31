import type { Page } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { writeFileSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { folderWorkspaceKey } from '../../../../src/shared/workspace/identity/workspace-scope'

export const homeFull = '完全访问时，打开团队助手的两份历史、两个原标签和工作区文件'
export const homeDenied = '恢复只读后，用相同地址重试并由主人逐个复读'

function rpc(page: Page, selector?: string) {
  return (method: string, params: Record<string, unknown>) =>
    page.evaluate(
      ({ selector, method, params }) =>
        selector
          ? window.api.runtimeEnvironments.call({ selector, method, params })
          : window.api.runtime.call({ method, params }),
      { selector, method, params }
    )
}

export async function prepareCard(
  owner: Page,
  guest: Page,
  environment: string,
  root: string,
  team: { id: string; folder: string; folderWorkspaceId: string }
) {
  const local = rpc(owner)
  const paired = rpc(guest, environment)
  const botId = team.id
  const token = randomUUID()
  const relativePath = `check-${token}.txt`
  const content = `owner-file-${randomUUID()}`
  expect(team.folder).toMatch(/^[a-z0-9-]+$/)
  const dir = join(root, 'bots', team.folder)
  expect(realpathSync.native(dir)).toBe(dir)
  writeFileSync(join(dir, relativePath), content, { flag: 'wx' })
  const worktree = `id:${folderWorkspaceKey(team.folderWorkspaceId)}`
  const session = z.object({
    ok: z.literal(true),
    result: z.object({ sessionId: z.string().min(1) })
  })
  // A blank Home can be reused by session.start. Open the separate tab first.
  const other = session.parse(await local('bots.session.start', { botId, agent: 'claude' })).result
    .sessionId
  const main = session.parse(await local('bots.chat.open', { botId })).result.sessionId
  expect(main).not.toBe(other)
  const labels = new Map([
    [main, `home-${token}`],
    [other, `side-${token}`]
  ])
  for (const [sessionId, name] of labels) {
    expect(await local('agentSession.rename', { sessionId, name })).toMatchObject({
      ok: true,
      result: { name, applied: true }
    })
  }
  async function checkHome(call: ReturnType<typeof rpc>, allowed: boolean) {
    const read = async (
      method: string,
      params: Record<string, unknown>,
      result: Record<string, unknown>
    ) => {
      const reply = await call(method, params)
      if (allowed) {
        expect(reply, method).toMatchObject({ ok: true, result })
      } else {
        expect(reply, method).toMatchObject({ ok: false, error: { code: 'forbidden' } })
        expect(reply).not.toHaveProperty('result')
        for (const value of [token, content, main, other]) {
          expect(JSON.stringify(reply).includes(value)).toBe(false)
        }
      }
    }
    await read('files.read', { worktree, relativePath }, { content })
    for (const [sessionId, title] of labels) {
      await read(
        'agentSession.history',
        { sessionId, direction: 'tail', limit: 50 },
        { ok: true, page: expect.any(Object) }
      )
      await read(
        'bots.chats.open',
        { bot: botId, chatId: sessionId, focus: false },
        { sessionId, title, focused: false }
      )
    }
  }
  return async function home(full: boolean) {
    await checkHome(paired, full)
    await checkHome(local, true)
    return full
      ? '访客与主人均读到两个不同会话的标题、历史页和测试文件。'
      : '访客五次请求均明确拒绝，主人仍读到两个原始标题、历史页和文件原文。'
  }
}
