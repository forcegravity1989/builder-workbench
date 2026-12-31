import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { z } from 'zod'
import {
  createStructuredAgentSessionOperationId,
  structuredAgentSessionPayloadFingerprint
} from '../../../../src/shared/agent-session/lifecycle/operations/structured-agent-session-mutation'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { installClaudeStubForGolden } from '../../../e2e/golden-journeys/multi-window/multi-window-bot-golden-setup'
import { withLocalBots } from '../../support/local-bots'
import { projectTest } from '../../support/project-links'
import { evidence } from '../../support/evidence'
import { notes } from '../../support/version-projects'

const test = projectTest.extend<{ slowProvider: ReturnType<typeof installClaudeStubForGolden> }>({
  slowProvider: async ({ projects }, provide) =>
    provide(installClaudeStubForGolden(path.dirname(projects.A))),
  launchEnv: async ({ slowProvider }, provide) => {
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
    await provide({
      [key]: [slowProvider.binDir, ...dirs].join(path.delimiter),
      CLAUDE_CODE_OAUTH_TOKEN: '',
      CLAUDE_CODE_OAUTH_TOKEN_FILE_DESCRIPTOR: '',
      ANTHROPIC_API_KEY: '',
      ANTHROPIC_AUTH_TOKEN: '',
      ANTHROPIC_BASE_URL: 'http://127.0.0.1:1'
    })
  }
})

const block = '在助手主聊天发送测试词，等当前回合开始后请求清空'
const finish = '等待原回合答复，再读回原消息和回合编号'
const key = 'M235/clearWhenSettled/activeTurn'
const historyPage = z.object({
  sessionId: z.string(),
  fence: z.number(),
  working: z.boolean().optional(),
  latestTurn: z
    .object({ turn: z.object({ turnId: z.string().min(1), state: z.string() }) })
    .nullish(),
  items: z.array(
    z.object({
      itemId: z.string(),
      body: z.object({
        kind: z.string(),
        role: z.string().optional(),
        blocks: z.array(z.unknown()).optional()
      })
    })
  )
})

test.use({ trace: 'off' })
test(
  'M235-03 · 主聊天正在回复时拒绝清空，原消息仍在且原回合正常答复',
  notes(
    'M235',
    { 'clearWhenSettled/activeTurn': [block, finish] },
    '助手尚未答复，提交一次清空请求，随后检查同一轮是否继续完成。',
    '本机临时助手，使用 Orca 离线 Claude 程序的慢回合，不执行工具。',
    '从聊天框发送合成消息，通过桌面会话接口提交 /clear，核对拒绝原因、界面和历史。未操作斜线菜单或启动子任务。'
  ),
  async ({ workbenchPage: page, slowProvider }, info) => {
    test.setTimeout(190000)
    const wrapper = `"${slowProvider.wrapperPath}"`
    await page.evaluate(
      (wrapper) =>
        window.__store!.getState().updateSettingsOrThrow({
          defaultTuiAgent: 'claude',
          nativeChatProviders: { claude: true, codex: true },
          claudeCodeThemeSyncOffer: 'settled',
          agentCmdOverrides: { claude: wrapper }
        }),
      wrapper
    )
    await withLocalBots(page, ['本机回合助手'], async ([bot]) => {
      const call = async (method: string, params: Record<string, unknown>) =>
        page.evaluate(
          async ({ method, params }) => {
            const reply = await window.api.runtime.call({ method, params })
            if (!reply.ok) {
              throw new Error(`${method} 未到达会话服务`)
            }
            return reply.result
          },
          { method, params }
        )
      const list = page.locator('[data-bot-sidebar-list]')
      const expand = page.getByRole('button', { name: /展开 Bots|Expand Bots/i })
      await expect(list.or(expand).filter({ visible: true }).first()).toBeVisible()
      if (await expand.isVisible()) {
        await expand.click()
      }
      await list
        .locator(`[data-bot-sidebar-entry="local/${bot.id}"]`)
        .getByText(bot.name, { exact: true })
        .click()
      const chat = page.locator('[data-native-chat-root="true"]:visible')
      await expect(chat.getByRole('textbox')).toBeVisible({ timeout: 30000 })
      const { sessionId } = z
        .object({ sessionId: z.string().min(1) })
        .parse(await call('bots.chat.open', { botId: bot.id }))
      const marker = `slow-${randomUUID()}`
      const inputLog = slowProvider.launchLogPath.replace(/\.jsonl$/, '-inputs.jsonl')
      const history = async () => {
        const result = await call('agentSession.history', {
          sessionId,
          direction: 'tail',
          limit: 50
        })
        const { page } = z.object({ ok: z.literal(true), page: historyPage }).parse(result)
        expect(page.sessionId).toBe(sessionId)
        const user = page.items.filter(
          (item) =>
            item.body.kind === 'message' &&
            item.body.role === 'user' &&
            JSON.stringify(item.body.blocks ?? []).includes(marker)
        )
        return {
          turn: page.latestTurn?.turn,
          working: page.working,
          fence: page.fence,
          ids: user.map((i) => i.itemId)
        }
      }
      const text = chat.getByText(marker, { exact: true })
      const answer = chat.getByText('Stub reply.', { exact: true })
      const proof = await evidence(page, info)
      let turnId = ''
      let itemId = ''
      try {
        await proof.check(
          block,
          '清空因当前回合正在运行而被拒，原消息及回合编号未变。',
          text,
          async () => {
            expect(
              await page.evaluate(
                async () => (await window.api.settings.get()).agentCmdOverrides?.claude
              )
            ).toBe(wrapper)
            await expect(answer).toHaveCount(0)
            await chat.getByRole('textbox').click()
            await page.keyboard.type(marker)
            await chat.getByRole('button', { name: /^(发送|Send)$/i }).click()
            await expect(text).toBeVisible({ timeout: 30000 })
            await expect.poll(history, { timeout: 30000 }).toMatchObject({
              turn: { state: 'running' },
              working: true,
              ids: [expect.any(String)]
            })
            await expect
              .poll(() => existsSync(inputLog) && readFileSync(inputLog, 'utf8').includes(marker), {
                timeout: 15000
              })
              .toBe(true)
            const before = await history()
            turnId = before.turn!.turnId
            itemId = before.ids[0]
            const method = 'agentSession.conversationCommand'
            const fields = { command: 'clear' }
            const result = await call(method, {
              ...fields,
              envelope: {
                sessionId,
                expectedRuntimeFence: before.fence,
                clientOperationId: createStructuredAgentSessionOperationId(randomUUID),
                payloadFingerprint: structuredAgentSessionPayloadFingerprint({
                  method,
                  sessionId,
                  fields
                })
              }
            })
            expect(result).toMatchObject({
              ok: false,
              refusal: {
                code: 'agent_session_operation_invalid',
                details: { reason: 'turnActive' }
              }
            })
            expect(await history()).toEqual(before)
            await expect(text).toBeVisible()
            return '服务明确拒绝清空，用户消息和正在处理它的回合均保持原编号。'
          },
          [key]
        )
        await proof.check(
          finish,
          '原回合完成，测试词与离线答复都在主聊天中。',
          answer,
          async () => {
            await expect(answer).toBeVisible({ timeout: 90000 })
            await expect(text).toBeVisible()
            await expect.poll(history).toMatchObject({
              turn: { turnId, state: 'completed' },
              working: false,
              ids: [itemId]
            })
            expect(
              readFileSync(inputLog, 'utf8')
                .split(/\r?\n/)
                .filter((line) => line.includes(marker))
            ).toHaveLength(1)
            return '离线程序只收到一次测试词，原回合完成，聊天仍有原消息及答复。'
          },
          [key]
        )
      } finally {
        await proof.close()
      }
    })
  }
)
