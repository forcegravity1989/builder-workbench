import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { Page } from '@playwright/test'
import { z } from 'zod'
import { structuredAgentSessionCreateParams } from '../../../../src/shared/agent-session/lifecycle/operations/structured-agent-session-create'
import { createStructuredAgentSessionOperationId } from '../../../../src/shared/agent-session/lifecycle/operations/structured-agent-session-mutation'
import { structuredAgentSessionMessageSendMutation } from '../../../../src/shared/agent-session/requests/structured-agent-session-send-mutation'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { installClaudeStubForGolden } from '../../../e2e/golden-journeys/multi-window/multi-window-bot-golden-setup'
import { evidence } from '../../support/evidence'
import { withLocalDesktop, type LocalDesktop } from '../../support/local-desktop'
import { checkMode, withMembers } from '../../support/permission-pair'
import { pointNotes } from '../../support/point-notes'
import { projectTest } from '../../support/project-links'
import { verifyRuntimeListener } from '../../support/loopback'

const steps = [
  {
    key: 'approve',
    action: '甲在收权后同意原审批，主人复查同一待审批项',
    method: 'agentSession.respondToApproval'
  },
  {
    key: 'answer',
    action: '甲在收权后提交回答，主人复查同一问题',
    method: 'agentSession.respondToQuestion'
  },
  {
    key: 'queue',
    action: '甲在收权后提交排队消息的修改，主人复查原文和顺序',
    method: 'agentSession.queuedMessageUpdate'
  }
] as const
type Step = (typeof steps)[number]

// Feed the standard offline CLI two extra provider requests. Nothing runs a tool or settles a request.
function pendingProvider(root: string) {
  const stub = installClaudeStubForGolden(root)
  const source = path.resolve('tests/e2e/fixtures/structured-claude-stub.cjs')
  const script = path.join(stub.binDir, 'pending.cjs')
  const answers = path.join(stub.binDir, 'responses.txt')
  writeFileSync(
    script,
    `
require(${JSON.stringify(source)})
const {randomUUID}=require('node:crypto')
const readline=require('node:readline').createInterface({input:process.stdin})
const requestId=randomUUID()
readline.on('line',line=>{
 const frame=JSON.parse(line)
 if(frame.type==='control_response' && frame.response?.request_id===requestId){
  require('node:fs').appendFileSync(${JSON.stringify(answers)},requestId+'\\n')
 }
 if(frame.type!=='user')return
 const body=JSON.stringify(frame.message)
 const ask=body.includes('slow-answer-')
 if(!ask && !body.includes('slow-approve-'))return
 const input=ask?{questions:[{header:'Draft',question:'Choose draft color',multiSelect:false,options:[{label:'Blue',description:'Blue draft'},{label:'Green',description:'Green draft'}]}]}:{file_path:'README.md'}
 const request={subtype:'can_use_tool',tool_name:ask?'AskUserQuestion':'Read',tool_use_id:'toolu_'+randomUUID(),requires_user_interaction:true,title:ask?'Choose draft color':'Review fixture file',input}
 process.stdout.write(JSON.stringify({type:'control_request',request_id:requestId,request})+'\\n')
})
`,
    { flag: 'wx' }
  )
  const wrapper = path.join(stub.binDir, 'pending.cmd')
  writeFileSync(
    wrapper,
    `@echo off\r\n"${process.execPath}" "${script}" "${stub.launchLogPath}" %*\r\n`,
    { flag: 'wx' }
  )
  return { ...stub, wrapper, answers }
}

const test = projectTest.extend<{ offline: ReturnType<typeof pendingProvider> }>({
  offline: async ({ projects }, provide) => provide(pendingProvider(path.dirname(projects.A))),
  launchEnv: async ({ offline }, provide) => {
    const key = Object.keys(process.env).find((k) => k.toLowerCase() === 'path') ?? 'PATH'
    const remaining = (process.env[key] ?? '')
      .split(path.delimiter)
      .filter(
        (dir) =>
          path.isAbsolute(dir) &&
          !['', '.exe', '.cmd', '.bat', '.com', '.ps1'].some((ext) =>
            existsSync(path.join(dir, `claude${ext}`))
          )
      )
    await provide({
      [key]: [offline.binDir, ...remaining].join(path.delimiter),
      CLAUDE_CODE_OAUTH_TOKEN: '',
      CLAUDE_CODE_OAUTH_TOKEN_FILE_DESCRIPTOR: '',
      ANTHROPIC_API_KEY: '',
      ANTHROPIC_AUTH_TOKEN: '',
      ANTHROPIC_BASE_URL: 'http://127.0.0.1:1'
    })
  }
})

async function activate(page: Page, tree: string, sessionId: string) {
  const tab = () =>
    page.evaluate(
      ({ tree, sessionId }) =>
        window
          .__store!.getState()
          .unifiedTabsByWorktree[tree]?.find(
            (t) => t.contentType === 'agent-session' && t.entityId === sessionId
          )?.id,
      { tree, sessionId }
    )
  await expect.poll(tab, { timeout: 30000 }).toBeTruthy()
  const id = await tab()
  if (!id) {
    throw new Error('未取得配对聊天标签')
  }
  await page.evaluate(
    ({ tree, id }) => window.__store!.getState().activateTab(id, { worktreeId: tree }),
    { tree, id }
  )
  const chat = page.locator('[data-native-chat-root="true"]:visible')
  await expect(chat).toHaveCount(1)
  return chat
}

async function start(owner: Page, tree: string, step: Step, wrapper: string) {
  const sessionId = `claude_${randomUUID().replaceAll('-', '_')}`
  const params = structuredAgentSessionCreateParams({
    sessionId,
    worktree: `id:${tree}`,
    agent: 'claude',
    randomUuid: randomUUID
  })
  expect(
    await owner.evaluate(
      (params) => window.api.runtime.call({ method: 'agentSession.create', params }),
      params
    )
  ).toMatchObject({ ok: true, result: { ok: true } })
  const send = async (text: string, queue = false) => {
    expect(
      await owner.evaluate(async () => (await window.api.settings.get()).agentCmdOverrides?.claude)
    ).toBe(wrapper)
    const history = await owner.evaluate(
      (sessionId) =>
        window.api.runtime.call({
          method: 'agentSession.history',
          params: { sessionId, direction: 'tail', limit: 1 }
        }),
      sessionId
    )
    const {
      result: {
        page: { fence }
      }
    } = z
      .object({
        ok: z.literal(true),
        result: z.object({ ok: z.literal(true), page: z.object({ fence: z.number() }) })
      })
      .parse(history)
    const mutation = structuredAgentSessionMessageSendMutation({
      sessionId,
      clientOperationId: createStructuredAgentSessionOperationId(randomUUID),
      expectedRuntimeFence: fence,
      ...(queue ? { delivery: 'queue-if-active' as const } : {}),
      body: { kind: 'message', role: 'user', blocks: [{ type: 'text', text }] }
    })
    expect(
      await owner.evaluate(
        (params) => window.api.runtime.call({ method: 'agentSession.send', params }),
        mutation
      )
    ).toMatchObject({ ok: true, result: { ok: true } })
  }
  const marker = `slow-${step.key}-${randomUUID()}`
  await send(marker)
  const queue = [`first-${randomUUID()}`, `next-${randomUUID()}`]
  if (step.key === 'queue') {
    await expect
      .poll(
        () =>
          owner.evaluate(async (sessionId) => {
            const result = await window.api.runtime.call({
              method: 'agentSession.history',
              params: { sessionId, direction: 'tail', limit: 1 }
            })
            if (!result.ok) {
              return false
            }
            const value = result.result
            return (
              !!value &&
              typeof value === 'object' &&
              'page' in value &&
              value.page &&
              typeof value.page === 'object' &&
              'working' in value.page &&
              value.page.working === true
            )
          }, sessionId),
        { timeout: 30000 }
      )
      .toBe(true)
    for (const message of queue) {
      await send(message, true)
    }
  }
  return { sessionId, queue, marker }
}

test.use({ trace: 'off', workbenchAppExtraEnv: { MONICA_E2E_DESKTOP_NETWORK: '1' } })
test(
  'M092-06 · 甲收权后审批、回答和修改排队消息均在原处失败，主机保留待办和原文',
  {
    annotation: [
      ...pointNotes('M092', {
        'pending/approve': steps[0].action,
        'pending/answer': steps[1].action,
        'pending/queue': steps[2].action
      }),
      { type: '环境', description: '本机双进程' },
      {
        type: '前提',
        description:
          'Windows 回环配对。主人使用本机离线 Claude 测试程序生成三段独立聊天，模拟审批、选择题和慢回合，不执行工具。'
      },
      {
        type: '场景',
        description:
          '甲在完全访问时打开每段聊天，主人收权后甲提交操作，核对原处提示、主机拒绝记录和原待办。'
      },
      {
        type: '范围',
        description:
          '验证真实桌面配对和宿主拒绝，智能体请求由测试程序提供。未验证真实模型、跨机或允许后的执行。'
      }
    ]
  },
  async ({ workbenchPage: owner, electronApp, projects, offline }, info) => {
    test.skip(
      process.platform !== 'win32' || process.env.MONICA_E2E_PAIRED !== '1',
      '仅 Windows 回环配对'
    )
    const identity = await electronApp.evaluate(({ app }) => ({
      pid: process.pid,
      userDataDir: app.getPath('userData')
    }))
    const host: LocalDesktop = {
      ...identity,
      page: owner,
      restart: async () => {
        throw new Error('本例不重启主机')
      }
    }
    await verifyRuntimeListener(host.userDataDir, host.pid)
    const wrapper = `"${offline.wrapper}"`
    await owner.evaluate(
      (wrapper) =>
        window.__store!.getState().updateSettingsOrThrow({
          nativeChatProviders: { claude: true, codex: true },
          defaultTuiAgent: 'claude',
          claudeCodeThemeSyncOffer: 'settled',
          agentCmdOverrides: { claude: wrapper }
        }),
      wrapper
    )
    await withLocalDesktop(info, async (guest) => {
      info.setTimeout(420000)
      const pair = { host, guest }
      await withMembers(pair, projects.A, async ({ first, list, dialog }) => {
        const row = list.getByLabel(first.name, { exact: true })
        const page = guest.page
        const proof = await evidence(page, info)
        try {
          for (const step of steps) {
            await row.getByText(/^(完全访问|Full access)$/i).click()
            await checkMode(pair, first, 'full')
            const { sessionId, queue, marker } = await start(owner, first.tree, step, wrapper)
            const inputPath = offline.launchLogPath.replace(/\.jsonl$/, '-inputs.jsonl')
            await expect
              .poll(
                () => existsSync(inputPath) && readFileSync(inputPath, 'utf8').includes(marker),
                { timeout: 20000 }
              )
              .toBe(true)
            const chat = await activate(page, first.tree, sessionId)
            await expect(chat).toContainText(marker, { timeout: 20000 })
            const card =
              step.key === 'approve'
                ? '[data-native-chat-approval-card]'
                : step.key === 'answer'
                  ? '[data-native-chat-question-card]'
                  : '[data-native-chat-queue]'
            const subject = step.key === 'approve' ? 'Review fixture file' : 'Choose draft color'
            const guestCard = chat.locator(card)
            const verifyPending = async () => {
              const read = await owner.evaluate(
                (sessionId) =>
                  window.api.runtime.call({
                    method: 'agentSession.history',
                    params: { sessionId, direction: 'tail', limit: 50 }
                  }),
                sessionId
              )
              const {
                result: { page: data }
              } = z
                .object({
                  ok: z.literal(true),
                  result: z.object({
                    ok: z.literal(true),
                    page: z.object({
                      sessionId: z.literal(sessionId),
                      actionablePromptIds: z.array(z.string()).optional(),
                      queuedMessages: z
                        .array(
                          z.object({
                            messageId: z.string(),
                            position: z.number(),
                            body: z.object({ blocks: z.array(z.object({ text: z.string() })) })
                          })
                        )
                        .nullish(),
                      items: z.array(
                        z.object({
                          itemId: z.string(),
                          body: z.object({ kind: z.string() }).passthrough()
                        })
                      )
                    })
                  })
                })
                .parse(read)
              if (step.key === 'queue') {
                const messages = data.queuedMessages ?? []
                expect(messages.map((m) => m.body.blocks.map((b) => b.text).join(''))).toEqual(
                  queue
                )
                return messages
              }
              const items = data.items.filter(
                (item) => item.body.kind === (step.key === 'approve' ? 'approval' : 'question')
              )
              expect(items).toHaveLength(1)
              expect(data.actionablePromptIds).toContain(items[0].itemId)
              expect(items[0].body).toMatchObject({ resolution: { state: 'pending' } })
              expect(JSON.stringify(items[0].body)).toContain(subject)
              return items
            }
            await expect(guestCard).toBeVisible()
            const baseline = await verifyPending()
            if (step.key === 'queue') {
              const target = guestCard
                .locator('[data-queued-message-id]')
                .filter({ hasText: queue[0] })
              await target.hover()
              await target.getByRole('button', { name: /编辑消息|Edit message/i }).click()
              const editor = guestCard.locator('[data-queued-message-editor]').getByRole('textbox')
              await editor.click()
              await page.keyboard.press('Control+End')
              await page.keyboard.type('-changed')
            } else {
              await expect(guestCard).toContainText(subject)
            }
            await row.getByText(/^(只读|Read-only)$/i).click()
            await checkMode(pair, first, 'team-read')
            await proof.check(
              step.action,
              '原操作处提示只读，主机记录同一成员本次拒绝，原待办或消息顺序与原文不变。',
              chat,
              async () => {
                await checkMode(pair, first, 'team-read')
                await expect(dialog).toBeVisible()
                const denial = chat
                  .or(page.locator('[data-sonner-toast]'))
                  .filter({ hasText: '这台主机只授予了只读访问' })
                  .first()
                await expect(denial).toBeHidden()
                const since = Date.now()
                if (step.key === 'approve') {
                  await guestCard
                    .getByRole('button', { name: /^(允许|允许一次|Allow|Allow once)$/i })
                    .click()
                } else if (step.key === 'answer') {
                  await guestCard.locator('[data-native-chat-answer-field]').fill('Blue draft')
                  await guestCard.getByRole('button', { name: /提交|Submit/i }).click()
                } else {
                  await guestCard
                    .locator('[data-queued-message-editor]')
                    .getByRole('button', { name: /^(保存|Save)$/i })
                    .click()
                }
                await expect(denial).toBeVisible()
                await expect
                  .poll(() =>
                    owner.evaluate(
                      async ({ since, memberId, deviceId, method }) => {
                        const { entries } = await window.api.mobile.listRuntimeAccessAudit({
                          since
                        })
                        return entries
                          .filter(
                            (e) =>
                              e.at >= since &&
                              e.deviceId === deviceId &&
                              e.memberId === memberId &&
                              e.method === method
                          )
                          .map((e) => [e.accessMode, e.result, e.errorCode])
                      },
                      {
                        since,
                        memberId: first.memberId,
                        deviceId: first.target.deviceId,
                        method: step.method
                      }
                    )
                  )
                  .toEqual([['team-read', 'denied', 'forbidden']])
                await expect(guestCard).toBeVisible()
                expect(await verifyPending()).toEqual(baseline)
                expect(existsSync(offline.answers)).toBe(false)
                return '同一成员的请求因只读被拒，原操作界面保留待办，主人看到原内容，离线程序未收到答复。'
              },
              [`M092/pending/${step.key}`]
            )
          }
        } finally {
          await proof.close()
        }
      })
    })
  }
)
