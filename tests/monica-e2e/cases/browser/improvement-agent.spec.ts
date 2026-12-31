import { TUI_AGENT_AUTO_PICK_ORDER } from '../../../../src/shared/agent-launch/catalog/tui-agent-selection'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import {
  getGoldenStubAgentLaunchEnv,
  GOLDEN_STUB_READY_MARKER
} from '../../../e2e/app-fixtures/golden-stub-agent'
import { FLOATING_TERMINAL_WORKTREE_ID } from '../../../../src/shared/workspace/identity/floating-workspace-id'
import { test, evidence } from '../../support/evidence'
import { pointNotes } from '../../support/point-notes'

const action = '在工作台选择一处内容写下批注，点击「交给改进助手」'
const verify = '查看浮窗中新开的会话和输入框，停在发送前'
test.use({ trace: 'off', launchEnv: getGoldenStubAgentLaunchEnv() })

test(
  'M104-02 · 批注交给默认的 Codex，只填入草稿，不自动发送',
  {
    annotation: [
      ...pointNotes('M104', { 'agent/assistant': [action, verify] }),
      { type: '环境', description: '专用剪贴板' },
      { type: '场景', description: '工作区可用两种智能体，从批注浮窗把反馈交给设为默认的 Codex。' },
      {
        type: '前提',
        description: '隔离桌面允许清空测试剪贴板。Codex 和 Claude 都指向 Orca 离线测试程序。'
      },
      {
        type: '范围',
        description:
          '使用实际工作台批注和终端输入，替代技能准备和两个模型。未发送内容、未连接服务。网页批注的候选菜单另验。'
      }
    ]
  },
  async ({ electronApp, workbenchPage: page, testRepoPath }, info) => {
    test.skip(
      process.platform !== 'win32' ||
        process.env.MONICA_E2E_PRIVATE_DESKTOP !== '1' ||
        process.env.MONICA_E2E_TEST_CLIPBOARD !== '1',
      '仅限专用测试剪贴板'
    )
    test.setTimeout(150000)
    const marker = `Note${randomUUID().slice(0, 8)}`
    const target = FLOATING_TERMINAL_WORKTREE_ID
    const proof = await evidence(page, info)
    const stub = await electronApp.evaluateHandle(
      ({ app, ipcMain }, path) => {
        if (
          app.isPackaged ||
          !process.env.ORCA_E2E_USER_DATA_DIR ||
          !('_invokeHandlers' in ipcMain) ||
          !(ipcMain._invokeHandlers instanceof Map)
        ) {
          throw new Error('需要隔离的测试应用')
        }
        type Call = { method: string; params?: { topic?: string } }
        const handlers: Map<string, (e: unknown, r: Call) => unknown> = ipcMain._invokeHandlers
        const original = handlers.get('runtime:call')
        if (!original) {
          throw new Error('缺少桌面调用入口')
        }
        let preparations = 0
        handlers.set('runtime:call', (e, r) => {
          if (r.method !== 'workbench.skills.prepare' || r.params?.topic !== 'improve-workbench') {
            return original(e, r)
          }
          preparations++
          return { ok: true, result: { skillPath: path } }
        })
        return { restore: () => handlers.set('runtime:call', original), count: () => preparations }
      },
      join(testRepoPath, 'improve-workbench', 'SKILL.md')
    )
    try {
      const enabled = TUI_AGENT_AUTO_PICK_ORDER.filter(
        (agent) => agent === 'claude' || agent === 'codex'
      )
      expect(enabled).toEqual(['claude', 'codex'])
      const settings = await page.evaluate(
        async (disabled) => {
          await window.__store!.getState().updateSettingsOrThrow({
            defaultTuiAgent: 'codex',
            disabledTuiAgents: disabled,
            floatingTerminalEnabled: true,
            agentCmdOverrides: { claude: 'golden-stub-agent', codex: 'golden-stub-agent' },
            agentDefaultArgs: { codex: '--codex-draft' },
            agentDefaultSurface: 'terminal'
          })
          const saved = window.__store!.getState().settings!
          return { agent: saved.defaultTuiAgent, disabled: saved.disabledTuiAgents }
        },
        TUI_AGENT_AUTO_PICK_ORDER.filter((agent) => agent !== 'claude' && agent !== 'codex')
      )
      expect(settings.agent).toBe(enabled[1])
      expect(
        TUI_AGENT_AUTO_PICK_ORDER.filter((agent) => !settings.disabled.includes(agent))
      ).toEqual(enabled)
      const tabs = () =>
        page.evaluate(
          (id) =>
            (window.__store!.getState().tabsByWorktree[id] ?? []).map((t) => ({
              id: t.id,
              agent: t.launchAgent
            })),
          target
        )
      const original = new Set((await tabs()).map((t) => t.id))
      const created = async () => (await tabs()).filter((t) => !original.has(t.id) && t.agent)
      const handoff = page.locator('[data-bw-send-improvement]')
      const object = page
        .locator('button[data-contextual-tour-target="tab-create-menu"]:visible')
        .first()
      await expect(object).toBeVisible()
      const bounds = await object.boundingBox()
      if (!bounds) {
        throw new Error('缺少批注对象')
      }
      await page.keyboard.press('Control+Alt+b')
      await expect(handoff).toBeVisible()
      await page.mouse.click(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2)
      const comment = page.locator('textarea[data-react-grab-input]:visible')
      await comment.fill(marker)
      await comment.press('Enter')
      await expect(page.locator('[data-react-grab-toolbar-comments]')).toHaveAttribute(
        'aria-label',
        /items/
      )
      await proof.check(
        action,
        '只新建一个 Codex 会话，未启动其他智能体。',
        page.locator('body'),
        async () => {
          expect(await created()).toEqual([])
          await handoff.click()
          await expect
            .poll(created, { timeout: 60000 })
            .toEqual([{ id: expect.any(String), agent: 'codex' }])
          expect(await stub.evaluate((s) => s.count())).toBe(1)
          return '改进助手只准备一次，浮窗只新增一个 Codex 会话。'
        },
        ['M104/agent/assistant']
      )
      await proof.check(
        verify,
        '默认会话中出现本次批注和改进指引，未出现发送记录。',
        page.locator('body'),
        async () => {
          const [tab] = await created()
          const rendered = () =>
            page.evaluate((id) => {
              const manager = window.__paneManagers?.get(id)
              const terminal =
                manager?.getActivePane?.()?.terminal ?? manager?.getPanes?.()[0]?.terminal
              if (!terminal) {
                return ''
              }
              const screen = terminal.buffer.active
              return Array.from(
                { length: terminal.rows },
                (_, i) => screen.getLine(i + screen.viewportY)?.translateToString(true) ?? ''
              ).join('')
            }, tab.id)
          await expect.poll(rendered, { timeout: 60000 }).toContain(marker)
          await expect.poll(rendered).toContain('SKILL.md')
          const text = await rendered()
          expect(text).toContain(GOLDEN_STUB_READY_MARKER)
          expect(text).toContain('›')
          expect(text).not.toContain('GOLDEN_STUB_AGENT_SUBMITTED')
          await page.keyboard.type('Extra')
          await expect.poll(rendered).toContain('Extra')
          const latest = await rendered()
          expect(latest).toContain(marker)
          expect(latest).not.toContain('GOLDEN_STUB_AGENT_SUBMITTED')
          expect(await created()).toEqual([tab])
          return '终端的待编辑输入中保留本次批注和技能路径，未收到提交记录。'
        },
        ['M104/agent/assistant']
      )
    } finally {
      await stub.evaluate((s) => {
        s.restore()
      })
      await stub.dispose()
      await electronApp.evaluate(async ({ clipboard }) => {
        await clipboard.clear()
      })
      await proof.close()
    }
  }
)
