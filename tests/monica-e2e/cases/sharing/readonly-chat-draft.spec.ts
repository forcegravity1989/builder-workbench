import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { structuredAgentSessionCreateParams } from '../../../../src/shared/agent-session/lifecycle/operations/structured-agent-session-create'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { installClaudeStubForGolden } from '../../../e2e/golden-journeys/multi-window/multi-window-bot-golden-setup'
import { evidence } from '../../support/evidence'
import { checkMode, withMembers } from '../../support/permission-pair'
import { pointNotes } from '../../support/point-notes'
import { test } from '../../support/read-only-pair'

const send = '在已打开的配对聊天收权后，甲输入唯一短句并点击发送'
const edit = '甲在原输入框追加文字，主人复查同一会话历史与拒绝记录'
const ids = ['M092/send/edit']

test.use({ trace: 'off' })
test(
  'M092-05 · 收权后发送被主机拒绝，原聊天仍能逐字编辑未发送的草稿',
  {
    annotation: [
      ...pointNotes('M092', { 'send/edit': [send, edit] }),
      { type: '环境', description: '本机双进程' },
      {
        type: '前提',
        description:
          'Windows 隔离主机和成员仅用回环配对。两端结构化聊天均绑定 Orca 离线 Claude 测试程序，主人创建空会话。'
      },
      {
        type: '场景',
        description:
          '先让甲完全访问并打开聊天。双方确认收权后甲发送一次，修改原文，主人从历史和访问记录核对。'
      },
      {
        type: '范围',
        description:
          '只验新聊天首次发送的只读拒绝和可编辑草稿。未验真实模型、审批、问题、队列或物理双机。'
      }
    ]
  },
  async ({ pair, projects }, info) => {
    const stub = installClaudeStubForGolden(dirname(projects.A))
    const command = `"${stub.wrapperPath}"`
    expect(existsSync(stub.wrapperPath)).toBe(true)
    const owner = pair.host.page
    await withMembers(pair, projects.A, async ({ first, list }) => {
      const page = pair.guest.page
      for (const desktop of [pair.host.page, pair.guest.page]) {
        await desktop.evaluate(
          (wrapper) =>
            window.__store!.getState().updateSettingsOrThrow({
              nativeChatProviders: { claude: true, codex: true },
              defaultTuiAgent: 'claude',
              claudeCodeThemeSyncOffer: 'settled',
              agentCmdOverrides: { claude: wrapper }
            }),
          command
        )
      }
      const checkOffline = async () => {
        for (const desktop of [pair.host.page, pair.guest.page]) {
          expect(
            await desktop.evaluate(
              async () => (await window.api.settings.get()).agentCmdOverrides?.claude
            )
          ).toBe(command)
        }
      }
      await checkOffline()
      const row = list.getByLabel(first.name, { exact: true })
      await row.getByText(/^(完全访问|Full access)$/i).click()
      await checkMode(pair, first, 'full')
      const sessionId = `claude_${randomUUID().replaceAll('-', '_')}`
      const tree = first.tree
      const params = structuredAgentSessionCreateParams({
        sessionId,
        worktree: `id:${tree}`,
        agent: 'claude',
        randomUuid: randomUUID
      })
      // Desktop IPC creates a session at rest. The test never sends a privileged turn.
      expect(
        await owner.evaluate(
          (params) => window.api.runtime.call({ method: 'agentSession.create', params }),
          params
        )
      ).toMatchObject({ ok: true, result: { ok: true } })
      const history = async () => {
        const result = await owner.evaluate(
          (sessionId) =>
            window.api.runtime.call({
              method: 'agentSession.history',
              params: { sessionId, direction: 'tail', limit: 50 }
            }),
          sessionId
        )
        if (!result.ok) {
          throw new Error('无法读取主机历史')
        }
        expect(result.result).toMatchObject({ ok: true, page: expect.any(Object) })
        return JSON.stringify(result.result)
      }
      const findTab = () =>
        page.evaluate(
          ({ tree, sessionId }) => {
            const state = window.__store!.getState()
            return state.unifiedTabsByWorktree[tree]?.find(
              (t) => t.contentType === 'agent-session' && t.entityId === sessionId
            )?.id
          },
          { tree, sessionId }
        )
      await expect.poll(findTab, { timeout: 30000 }).toBeTruthy()
      const tab = await findTab()
      if (!tab) {
        throw new Error('未同步主机聊天')
      }
      await page.evaluate(
        ({ tree, tab }) => window.__store!.getState().activateTab(tab, { worktreeId: tree }),
        { tree, tab }
      )
      const chat = page.locator('[data-native-chat-root="true"]:visible')
      const input = chat.getByRole('textbox')
      await expect(input).toBeEditable()
      const original = await input.elementHandle()
      const text = () =>
        input.evaluate((el) =>
          el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement
            ? el.value
            : el.innerText
        )
      const marker = `draft-${randomUUID()}`
      const current = async () => {
        await checkMode(pair, first, 'team-read')
        await checkOffline()
        expect(await findTab()).toBe(tab)
        expect(await input.evaluate((el, target) => el === target, original)).toBe(true)
        expect(await page.evaluate(() => window.__store!.getState().activeWorktreeId)).toBe(tree)
      }
      await row.getByText(/^(只读|Read-only)$/i).click()
      await current()
      expect(await history()).not.toContain(marker)
      const proof = await evidence(page, info)
      let since = 0
      const denied = () =>
        owner.evaluate(
          async ({ since, memberId, deviceId }) => {
            const { entries } = await window.api.mobile.listRuntimeAccessAudit({ since })
            return entries
              .filter(
                (e) =>
                  e.at >= since &&
                  e.memberId === memberId &&
                  e.deviceId === deviceId &&
                  e.method === 'agentSession.send'
              )
              .map((e) => [e.accessMode, e.result, e.errorCode])
          },
          { since, memberId: first.memberId, deviceId: first.target.deviceId }
        )
      const blocked = [['team-read', 'denied', 'forbidden']]
      try {
        await proof.check(
          send,
          '原聊天说明只读，短句逐字保留，主人仅收到一次发送请求并拒绝。',
          chat,
          async () => {
            await input.click()
            await page.keyboard.type(marker)
            await expect.poll(text).toBe(marker)
            await current()
            since = Date.now()
            await chat.getByRole('button', { name: /^(发送|Send)$/i }).click()
            await expect.poll(denied, { timeout: 30000 }).toEqual(blocked)
            await expect(chat).toContainText('这台主机只授予了只读访问')
            await expect.poll(text).toBe(marker)
            await current()
            return '主机记录同一成员一次只读拒绝。聊天内说明只读，原文完整保留。'
          },
          ids
        )
        await proof.check(
          edit,
          '原输入框可以追加文字，主机历史和离线智能体输入均没有原短句。',
          input,
          async () => {
            await expect(input).toBeEditable()
            await input.click()
            await page.keyboard.press('Control+End')
            await page.keyboard.type('-edited')
            await expect.poll(text).toBe(`${marker}-edited`)
            await current()
            expect(await history()).not.toContain(marker)
            expect(await denied()).toEqual(blocked)
            const log = stub.launchLogPath.replace(/\.jsonl$/, '-inputs.jsonl')
            if (existsSync(log)) {
              expect(readFileSync(log, 'utf8')).not.toContain(marker)
            }
            return '原输入框追加成功，同一会话无该消息，仍只有一条发送拒绝，离线程序未记录此短句。'
          },
          ids
        )
      } finally {
        await proof.close()
      }
    })
  }
)
