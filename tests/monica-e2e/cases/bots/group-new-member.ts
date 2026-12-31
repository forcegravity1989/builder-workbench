import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import type { Locator, Page, TestInfo } from '@playwright/test'
import { z } from 'zod'
import { BotGroupMessageSchema } from '../../../../src/shared/bots/bot-group-schema'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { installClaudeStubForGolden } from '../../../e2e/golden-journeys/multi-window/multi-window-bot-golden-setup'
import { evidence } from '../../support/evidence'
import { verifyVitest } from '../../support/vitest-case'

export const send = '乙从甲的群提及新成员甲复核，核对宿主收到的消息和回复'
export const reopen = '乙切到自己的群后重开甲群，两边复查同一回复与投递状态'

// LocalDesktop inherits the test worker environment at launch, rather than the launchEnv fixture.
export async function withGroupProvider(root: string, run: () => Promise<void>) {
  if (
    Object.keys(process.env).some(
      (k) => /^(ANTHROPIC_|CLAUDE_CODE_OAUTH)/i.test(k) && process.env[k]
    )
  ) {
    throw new Error('仅可使用没有 Claude 授权和外部服务配置的隔离测试终端')
  }
  const stub = installClaudeStubForGolden(root)
  const key = Object.keys(process.env).find((k) => k.toLowerCase() === 'path') ?? 'PATH'
  const dirs = (process.env[key] ?? '')
    .split(path.delimiter)
    .filter(
      (dir) =>
        path.isAbsolute(dir) &&
        !dir.includes('%') &&
        !['', '.cmd', '.exe', '.ps1', '.bat', '.com'].some((ext) =>
          existsSync(path.join(dir, `claude${ext}`))
        )
    )
  const overrides = {
    [key]: [stub.binDir, ...dirs].join(path.delimiter),
    ANTHROPIC_BASE_URL: 'http://127.0.0.1:1'
  }
  const prior = Object.keys(overrides).map((name) => [name, process.env[name]] as const)
  try {
    Object.assign(process.env, overrides)
    await run()
  } finally {
    for (const [name, value] of prior) {
      if (value === undefined) {
        delete process.env[name]
      } else {
        process.env[name] = value
      }
    }
  }
}

export async function configureGroupProvider(page: Page, root: string) {
  const cmd = `"${path.join(root, 'stub-bin', 'claude.cmd')}"`
  await page.evaluate(
    (wrapper) =>
      window.__store!.getState().updateSettingsOrThrow({
        defaultTuiAgent: 'claude',
        nativeChatProviders: { claude: true, codex: true },
        claudeCodeThemeSyncOffer: 'settled',
        agentCmdOverrides: { claude: wrapper }
      }),
    cmd
  )
  expect(
    await page.evaluate(async () => (await window.api.settings.get()).agentCmdOverrides?.claude)
  ).toBe(cmd)
}

async function posts(page: Page, groupId: string, selector?: string) {
  const result = await page.evaluate(
    async ({ selector, groupId }) => {
      const request = { method: 'bots.groups.read', params: { groupId } }
      const reply = selector
        ? await window.api.runtimeEnvironments.call({ selector, ...request })
        : await window.api.runtime.call(request)
      if (!reply.ok) {
        throw new Error('无法重读原群')
      }
      return reply.result
    },
    { selector, groupId }
  )
  return z.object({ messages: BotGroupMessageSchema.array() }).parse(result).messages
}

export async function verifyNewMember(
  owner: Page,
  guest: Page,
  info: TestInfo,
  root: string,
  member: { id: string; name: string },
  groupId: string,
  selector: string,
  original: Locator,
  other: Locator
) {
  const proof = await evidence(guest, info)
  const room = (page: Page) => page.locator(`[data-bot-group="${groupId}"]:visible`)
  const answer = (page: Page) => room(page).getByText('Stub reply.', { exact: true })
  const log = path.join(root, 'claude-stub-launches-inputs.jsonl')
  const marker = randomUUID()
  const text = `@${member.name} ${marker}`
  const read = async (page: Page) =>
    (await posts(page, groupId, page === owner ? undefined : selector)).filter(
      (p) => p.text === text
    )
  const shown = async (page: Page) => {
    await expect(answer(page)).toBeVisible({ timeout: 30000 })
    await expect(answer(page)).toHaveCount(1)
    await expect(room(page).getByText(marker, { exact: false })).toHaveCount(1)
  }
  let delivered = ''
  let operation = ''
  try {
    await proof.check(
      send,
      '乙只唤醒新增的甲复核。甲收到唯一一条提及，乙在原群看到回复。',
      answer(guest),
      async () => {
        await original.click()
        const input = room(guest).getByRole('textbox')
        await input.click()
        await guest.keyboard.insertText(text)
        await room(guest)
          .getByRole('button', { name: /^(发送|Send)$/i })
          .click()
        await expect
          .poll(() => read(owner), { timeout: 45000 })
          .toMatchObject([
            {
              groupId,
              author: { kind: 'owner' },
              turns: [{ botId: member.id, reply: 'Stub reply.', outcome: 'success' }]
            }
          ])
        const [post] = await read(owner)
        expect(post.remoteAsks ?? []).toHaveLength(0)
        expect(post.turns[0].error).toBeUndefined()
        delivered = post.id
        operation = post.turns[0].operationId
        expect(operation).not.toBe('')
        await shown(guest)
        expect(
          readFileSync(log, 'utf8')
            .split(/\r?\n/)
            .filter((line) => line.includes(marker))
        ).toHaveLength(1)
        return `甲的会话只收到一次测试词，消息 ${delivered} 只为甲复核产生一个成功回合。乙已见回复。`
      },
      ['M169/manage/send']
    )
    await proof.check(
      reopen,
      '两端只有同一条消息与成功回复，迟到的发送回执不能将已投递改回发送中。',
      answer(guest),
      async () => {
        await other.click()
        await expect(room(guest)).toBeHidden()
        await original.click()
        for (const page of [owner, guest]) {
          await shown(page)
          const saved = await read(page)
          expect(saved).toMatchObject([
            {
              id: delivered,
              groupId,
              turns: [
                {
                  operationId: operation,
                  botId: member.id,
                  reply: 'Stub reply.',
                  outcome: 'success'
                }
              ]
            }
          ])
          expect(saved[0].turns[0].error).toBeUndefined()
        }
        // The new member runs on the group owner. Exercise the remote-ask ordering race separately.
        await verifyVitest(
          'src/shared/bots/bot-group-cross-host.test.ts',
          'bot-group-cross-host',
          'does not regress settled remoteAsks when a late sent response arrives after a recent read'
        )
        return `两端读回同一消息和成功回合 ${operation}，回复各一条。既有乱序检查确认已投递状态未倒退。`
      },
      ['M169/manage/send']
    )
  } finally {
    await proof.close()
  }
}
