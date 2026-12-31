import { randomUUID } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import path from 'node:path'
import { z } from 'zod'
import {
  createStructuredAgentSessionOperationId,
  structuredAgentSessionPayloadFingerprint
} from '../../../../src/shared/agent-session/lifecycle/operations/structured-agent-session-mutation'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { withLocalBots } from '../../support/local-bots'
import { botProviderTest as test } from '../../support/offline-bot-provider'
import { evidence } from '../../support/evidence'
import { pointNotes } from '../../support/point-notes'

const action = '等前台答复完成，在子任务运行时清空，核对拒绝原因和原消息，再让子任务结束后重试'

const snapshot = z.object({
  ok: z.literal(true),
  page: z.object({
    sessionId: z.string(),
    fence: z.number(),
    latestTurn: z.object({ turn: z.object({ turnId: z.string(), state: z.string() }) }).nullish(),
    items: z.array(
      z.object({
        itemId: z.string(),
        body: z.object({
          kind: z.string(),
          role: z.string().optional(),
          blocks: z.array(z.unknown()).optional()
        })
      })
    ),
    backgroundTasks: z
      .object({
        children: z
          .array(
            z.object({
              providerId: z.string().optional(),
              state: z.string(),
              membership: z.string()
            })
          )
          .optional()
      })
      .nullable()
  })
})

test.use({ trace: 'off' })
test(
  'M235-04 · 助手已经答复但子任务仍在运行时拒绝清空，子任务完成后才放行',
  {
    annotation: [
      ...pointNotes('M235', ['clearWhenSettled']),
      { type: '环境', description: '本机工作树' },
      { type: '场景', description: '主聊天已有一条用户消息和答复，仍需等待同一会话的后台子任务。' },
      {
        type: '前提',
        description: 'Windows 临时助手。离线 Claude 程序按协议报告一个可控的后台命令。'
      },
      {
        type: '范围',
        description:
          '只验执行中的子任务。未覆盖等待用户回复的状态，因此不计入整条条件。后台命令由协议事件模拟。'
      }
    ]
  },
  async ({ workbenchPage: page, stub }, info) => {
    test.skip(process.platform !== 'win32', '使用专属的 Windows 离线命令')
    test.setTimeout(150000)
    const marker = `child-${randomUUID()}`
    const launcher = path.join(stub.binDir, 'child-probe.cmd')
    const args = [
      process.execPath,
      path.join(__dirname, 'child-roster.cjs'),
      stub.launchLogPath,
      marker
    ]
    expect(args.some((value) => /["%\r\n]/.test(value))).toBe(false)
    writeFileSync(launcher, `@echo off\r\n${args.map((value) => `"${value}"`).join(' ')} %*\r\n`, {
      flag: 'wx'
    })
    await page.evaluate(
      (wrapper) =>
        window.__store!.getState().updateSettingsOrThrow({
          defaultTuiAgent: 'claude',
          nativeChatProviders: { claude: true, codex: true },
          claudeCodeThemeSyncOffer: 'settled',
          agentCmdOverrides: { claude: wrapper }
        }),
      `"${launcher}"`
    )
    await withLocalBots(page, ['子任务检查助手'], async ([bot]) => {
      const call = async (method: string, params: Record<string, unknown>) =>
        page.evaluate(
          async (r) => {
            const response = await window.api.runtime.call(r)
            if (!response.ok) {
              throw new Error(`无法访问 ${r.method}`)
            }
            return response.result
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
      const history = async () => {
        const { page: record } = snapshot.parse(
          await call('agentSession.history', { sessionId, direction: 'tail', limit: 50 })
        )
        expect(record.sessionId).toBe(sessionId)
        return {
          fence: record.fence,
          turn: record.latestTurn?.turn,
          ids: record.items
            .filter(
              (i) =>
                i.body.kind === 'message' &&
                i.body.role === 'user' &&
                JSON.stringify(i.body.blocks ?? []).includes(marker)
            )
            .map((i) => i.itemId),
          children: record.backgroundTasks?.children ?? []
        }
      }
      const clear = (expectedRuntimeFence: number) => {
        const method = 'agentSession.conversationCommand'
        const fields = { command: 'clear' }
        return call(method, {
          ...fields,
          envelope: {
            sessionId,
            expectedRuntimeFence,
            clientOperationId: createStructuredAgentSessionOperationId(randomUUID),
            payloadFingerprint: structuredAgentSessionPayloadFingerprint({
              method,
              sessionId,
              fields
            })
          }
        })
      }
      const original = chat.getByText(marker, { exact: true })
      const proof = await evidence(page, info)
      try {
        await proof.check(
          action,
          '前台回合已结束，子任务仍在执行。拒绝清空且消息编号不变，子任务完成后清空成功。',
          chat.getByRole('textbox'),
          async () => {
            await chat.getByRole('textbox').click()
            await page.keyboard.type(marker)
            await chat.getByRole('button', { name: /^(发送|Send)$/i }).click()
            await expect(chat.getByText('Stub reply.', { exact: true })).toBeVisible({
              timeout: 45000
            })
            await expect.poll(history, { timeout: 15000 }).toMatchObject({
              turn: { state: 'completed' },
              ids: [expect.any(String)],
              children: [{ providerId: marker, state: 'working', membership: 'live' }]
            })
            const before = await history()
            await info.attach('清空前的回合与子任务', {
              body: JSON.stringify(before),
              contentType: 'application/json'
            })
            const refusal = await clear(before.fence)
            expect(refusal).toMatchObject({
              ok: false,
              refusal: {
                code: 'agent_session_operation_invalid',
                details: { reason: 'backgroundTasksRunning' }
              }
            })
            expect(await history()).toEqual(before)
            await info.attach('清空请求被拒', {
              body: JSON.stringify(refusal),
              contentType: 'application/json'
            })
            await expect(original).toBeVisible()
            await info.attach('保留的原消息', {
              body: await original.screenshot(),
              contentType: 'image/png'
            })
            writeFileSync(`${stub.launchLogPath}.finish`, 'done', { flag: 'wx' })
            await expect.poll(history, { timeout: 15000 }).toEqual({ ...before, children: [] })
            expect(await clear(before.fence)).toMatchObject({
              ok: true,
              value: { command: 'clear', state: 'completed' }
            })
            return '前台回合已完成。运行中的子任务阻止了清空，原消息和回合编号均保留。子任务退出运行列表后再次清空成功。'
          },
          []
        )
      } finally {
        await proof.close()
      }
    })
  }
)
