import { randomUUID } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import path from 'node:path'
import { z } from 'zod'
import {
  createStructuredAgentSessionOperationId,
  structuredAgentSessionPayloadFingerprint
} from '../../../../src/shared/agent-session/lifecycle/operations/structured-agent-session-mutation'
import { isAgentSessionProviderContextBoundary } from '../../../../src/shared/agent-session/conversation-context/agent-session-provider-context'
import { WorkerDockSnapshot } from '../../../../src/shared/orchestration/dock/worker-dock'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { withLocalBots } from '../../support/local-bots'
import { botProviderTest as test } from '../../support/offline-bot-provider'
import { evidence } from '../../support/evidence'
import { pointNotes } from '../../support/point-notes'

const working = '发送测试词，主聊天和子任务都在运行时请求清空'
const waiting = '子任务提问且主聊天尚未答复时再次请求清空'
const background = '撤回提问，等主聊天答复后在子任务仍运行时重试清空'
const finish = '等子任务失败退出，确认唯一的失败记录，核对空运行栏'
const reset = '在原聊天发送清空命令，核对原消息消失且对照聊天不变'
const empty = 'M235/clearWhenSettled/empty'
const key = 'M235/clearWhenSettled/child'

const snapshot = z.object({
  ok: z.literal(true),
  page: z.object({
    sessionId: z.string(),
    fence: z.number(),
    working: z.boolean().optional(),
    latestTurn: z.object({ turn: z.object({ turnId: z.string(), state: z.string() }) }).nullish(),
    items: z.array(
      z.object({
        itemId: z.string(),
        sequence: z.number(),
        body: z.object({
          kind: z.string(),
          contextClear: z.unknown().optional(),
          question: z.string().optional(),
          resolution: z.object({ state: z.string() }).optional(),
          role: z.string().optional(),
          blocks: z.array(z.unknown()).optional()
        })
      })
    ),
    backgroundTasks: z
      .object({
        workerDock: z.object({ revision: z.string().min(1), open: z.boolean() }).optional(),
        incomplete: z.boolean().optional(),
        tasks: z.array(z.unknown()).optional(),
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
  'M235-04 · 子任务执行或等人回答时保留原消息，回合和子任务均结束后才允许清空',
  {
    annotation: [
      ...pointNotes('M235', {
        'clearWhenSettled/child': [working, waiting, background],
        'clearWhenSettled/empty': [finish, reset]
      }),
      { type: '环境', description: '本机工作树' },
      {
        type: '场景',
        description:
          '子任务撤回提问后继续执行，晚于主聊天退出。确认失败记录后只剩空标记，清空当前聊天。'
      },
      {
        type: '前提',
        description:
          'Windows 两个临时助手，对照聊天已有独立消息。离线 Claude 程序按协议报告子任务并发起提问。'
      },
      {
        type: '范围',
        description:
          '拒绝路径调用会话接口，运行栏记录通过接口确认，放行路径在聊天框发送 /clear。不验真实模型、用户作答或运行栏按钮。'
      }
    ]
  },
  async ({ workbenchPage: page, stub }, info) => {
    test.skip(process.platform !== 'win32', '使用专属的 Windows 离线命令')
    test.setTimeout(190000)
    const marker = `slow-child-${randomUUID()}`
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
    await withLocalBots(page, ['子任务检查助手', '对照助手'], async ([bot, other]) => {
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
      const chat = page.locator('[data-native-chat-root="true"]:visible')
      const open = async (target: typeof bot) => {
        await list
          .locator(`[data-bot-sidebar-entry="local/${target.id}"]`)
          .getByText(target.name, { exact: true })
          .click()
        await expect(chat.getByRole('textbox')).toBeVisible({ timeout: 30000 })
        return z
          .object({ sessionId: z.string().min(1) })
          .parse(await call('bots.chat.open', { botId: target.id })).sessionId
      }
      const read = async (sessionId: string) => {
        const { page: record } = snapshot.parse(
          await call('agentSession.history', { sessionId, direction: 'tail', limit: 50 })
        )
        expect(record.sessionId).toBe(sessionId)
        return record
      }
      const send = async (text: string) => {
        await chat.getByRole('textbox').click()
        await page.keyboard.type(text)
        await chat.getByRole('button', { name: /^(发送|Send)$/i }).click()
      }
      const otherId = await open(other)
      const otherText = `control-${randomUUID()}`
      await send(otherText)
      const control = chat.getByText(otherText, { exact: true })
      await expect(control).toBeVisible({ timeout: 30000 })
      await expect(chat.getByText('Stub reply.', { exact: true })).toBeVisible({ timeout: 45000 })
      await expect.poll(async () => (await read(otherId)).latestTurn?.turn.state).toBe('completed')
      const controlRows = async () =>
        (await read(otherId)).items.filter(
          (i) =>
            i.body.kind === 'message' || isAgentSessionProviderContextBoundary(i.body.contextClear)
        )
      const kept = await controlRows()
      expect(
        kept.some(
          (i) => i.body.role === 'user' && JSON.stringify(i.body.blocks ?? []).includes(otherText)
        )
      ).toBe(true)
      expect(kept.some((i) => isAgentSessionProviderContextBoundary(i.body.contextClear))).toBe(
        false
      )
      expect(
        kept.some(
          (i) =>
            i.body.role === 'assistant' &&
            JSON.stringify(i.body.blocks ?? []).includes('Stub reply.')
        )
      ).toBe(true)
      const sessionId = await open(bot)
      expect(sessionId).not.toBe(otherId)
      await expect(control).toHaveCount(0)
      const history = async () => {
        const record = await read(sessionId)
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
      type RecordState = Awaited<ReturnType<typeof history>>
      const refused = async (expected: RecordState, reason: string) => {
        const before = await history()
        expect(before).toEqual(expected)
        const response = await clear(before.fence)
        expect(response).toMatchObject({
          ok: false,
          refusal: { code: 'agent_session_operation_invalid', details: { reason } }
        })
        expect(await history()).toEqual(before)
        await info.attach(`拒绝清空-${before.turn?.state}-${before.children[0]?.state}`, {
          body: JSON.stringify({ before, response }),
          contentType: 'application/json'
        })
      }
      const child = (state: string) => [{ providerId: marker, state, membership: 'live' }]
      let turnId = ''
      let itemId = ''
      let fence = -1
      try {
        await proof.check(
          working,
          '主聊天和子任务均在运行，因回合未结束拒绝清空，原消息仍在。',
          original,
          async () => {
            await send(marker)
            await expect(original).toBeVisible({ timeout: 30000 })
            await expect.poll(history, { timeout: 30000 }).toMatchObject({
              turn: { state: 'running' },
              ids: [expect.any(String)],
              children: child('working')
            })
            const before = await history()
            expect(before).toMatchObject({ turn: { state: 'running' }, children: child('working') })
            turnId = before.turn!.turnId
            itemId = before.ids[0]
            fence = before.fence
            await refused(before, 'turnActive')
            return '原回合和子任务均在运行，服务因当前回合未结束拒绝清空，原消息编号未变。'
          },
          [key]
        )
        const sameTurn = (state: string, children: RecordState['children']) => ({
          fence,
          ids: [itemId],
          turn: { turnId, state },
          children
        })
        await proof.check(
          waiting,
          '同一子任务等待用户作答，原回合仍在运行，清空被拒且问题和原消息均保留。',
          chat,
          async () => {
            writeFileSync(`${stub.launchLogPath}.ask`, 'ask', { flag: 'wx' })
            const pending = sameTurn('running', child('waiting'))
            await expect.poll(history, { timeout: 15000 }).toEqual(pending)
            const questions = async () =>
              (await read(sessionId)).items
                .filter(
                  (i) =>
                    i.body.kind === 'question' &&
                    i.body.question === '子任务应检查哪一组？' &&
                    i.body.resolution?.state === 'pending'
                )
                .map((i) => i.itemId)
            const card = await questions()
            expect(card).toHaveLength(1)
            await refused(pending, 'turnActive')
            expect(await questions()).toEqual(card)
            await expect(original).toBeVisible()
            return '同一子任务从运行转为待答，清空因回合未结束被拒，读回原回合、待答子任务和原消息。'
          },
          [key]
        )
        await proof.check(
          background,
          '主聊天已经答复，仍因后台子任务运行而拒绝清空，原消息仍在。',
          original,
          async () => {
            writeFileSync(`${stub.launchLogPath}.withdraw`, 'withdraw', { flag: 'wx' })
            await expect
              .poll(history, { timeout: 15000 })
              .toEqual(sameTurn('running', child('working')))
            await expect(chat.getByText('Stub reply.', { exact: true })).toBeVisible({
              timeout: 90000
            })
            const active = sameTurn('completed', child('working'))
            await expect.poll(history, { timeout: 15000 }).toEqual(active)
            await refused(active, 'backgroundTasksRunning')
            return '原回合已完成，运行中的子任务阻止清空，原消息编号不变。'
          },
          [key]
        )
        const roster = async () => {
          const record = await read(sessionId)
          expect(record.working).toBe(false)
          expect(record.backgroundTasks?.children).toEqual([])
          expect(record.backgroundTasks?.tasks ?? []).toEqual([])
          expect(record.backgroundTasks?.incomplete).not.toBe(true)
          expect(record.backgroundTasks?.workerDock?.open).toBe(false)
          return record.backgroundTasks?.workerDock
        }
        await proof.check(
          finish,
          '子任务退出后有一条失败记录。确认后运行栏只剩空标记，原消息仍在。',
          original,
          async () => {
            writeFileSync(`${stub.launchLogPath}.finish`, 'done', { flag: 'wx' })
            await expect.poll(history, { timeout: 15000 }).toEqual(sameTurn('completed', []))
            const party = `orca_session_id:${sessionId}`
            const dock = async () =>
              WorkerDockSnapshot.parse(
                await call('orchestration.workerDockRead', { party, currentOnly: false })
              )
            await expect
              .poll(async () => (await dock()).identities)
              .toMatchObject([{ kind: 'agent', state: 'failed', settlement: expect.any(String) }])
            const { dispatchId, settlement } = (await dock()).identities[0]
            expect(
              await call('orchestration.workerDockAcknowledge', {
                party,
                settlements: [{ dispatchId, settlement }],
                acknowledged: true
              })
            ).toMatchObject({ acknowledged: true })
            expect(await dock()).toMatchObject({ identities: [], rows: [], expired: false })
            await expect(async () => {
              await roster()
            }).toPass({ timeout: 15000 })
            await info.attach('运行栏空标记', {
              body: JSON.stringify(await roster()),
              contentType: 'application/json'
            })
            return '已确认一条失败记录，主聊天空闲，运行栏没有子任务和派发记录，空标记仍在。'
          },
          [empty]
        )
        await proof.check(
          reset,
          '聊天框执行 /clear，当前对话不再显示原消息，对照助手的消息和答复不变。',
          chat.getByRole('textbox'),
          async () => {
            await roster()
            await expect(original).toBeVisible()
            expect(
              (await read(sessionId)).items.some((i) =>
                isAgentSessionProviderContextBoundary(i.body.contextClear)
              )
            ).toBe(false)
            await send('/clear')
            await expect
              .poll(
                async () =>
                  (await read(sessionId)).items.some(
                    (i) =>
                      i.body.kind === 'status' &&
                      isAgentSessionProviderContextBoundary(i.body.contextClear)
                  ),
                { timeout: 30000 }
              )
              .toBe(true)
            const { items } = await read(sessionId)
            const boundaries = items.filter((i) =>
              isAgentSessionProviderContextBoundary(i.body.contextClear)
            )
            expect(boundaries).toHaveLength(1)
            const current = items.filter(
              (i) => i.sequence >= boundaries[0].sequence && i.body.kind === 'message'
            )
            expect(current.map((i) => i.itemId)).not.toContain(itemId)
            expect(JSON.stringify(current)).not.toContain(marker)
            await expect(original).toHaveCount(0)
            await expect(chat.getByText('Stub reply.', { exact: true })).toHaveCount(0)
            expect(await controlRows()).toEqual(kept)
            return '会话出现清空分界，原测试词与答复从当前聊天消失。对照助手的消息编号及内容均未改变。'
          },
          [empty]
        )
      } finally {
        await proof.close()
      }
    })
  }
)
