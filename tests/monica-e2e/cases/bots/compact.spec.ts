import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { test, evidence } from '../../support/evidence'
import { withLocalBots } from '../../support/local-bots'
import { pointNotes } from '../../support/point-notes'

const first = '普通模式下收起 Writer，保留 Review 的聊天'
const compact = '切换到紧凑模式'
const expand = '只展开 Writer'
const restore = '退出紧凑模式'
test(
  'M123-02 · 紧凑模式只展开一位助手，退出后恢复原来的聊天列表',
  {
    annotation: [
      ...pointNotes('M123', {
        'compact/fold': first,
        'compact/expand': [compact, expand],
        'compact/restore': restore
      }),
      { type: '场景', description: '查看一位助手的聊天，不打乱普通模式下两位助手各自的展开状态。' },
      { type: '环境', description: '本机工作树' },
      { type: '前提', description: '本机有 Review 和 Writer，各自有一条不同的聊天。' },
      {
        type: '范围',
        description:
          '隔离应用中仅提供聊天列表数据，按实际按钮收放。通过偏好切换模式，不验设置入口、真实消息或重启。'
      }
    ]
  },
  async ({ electronApp, workbenchPage: page }, info) => {
    // Follow Orca's bot-sidebar-entry-fixture, wrapping only the read via terminal-pty-write-spy's IPC pattern.
    await electronApp.evaluate(({ ipcMain }) => {
      type Request = { method: string; params?: { botId?: string } }
      if (!('_invokeHandlers' in ipcMain) || !(ipcMain._invokeHandlers instanceof Map)) {
        throw new Error('无法读取测试应用的主进程处理器')
      }
      const handlers: Map<string, (ev: unknown, args: Request) => unknown> = ipcMain._invokeHandlers
      const call = handlers.get('runtime:call')
      if (!call) {
        throw new Error('当前应用没有运行时调用入口')
      }
      handlers.set('runtime:call', (ev, r) => {
        if (r.method !== 'bots.chatTree' || !r.params?.botId) {
          return call(ev, r)
        }
        const chatId = r.params.botId
        return {
          ok: true,
          result: {
            workspaceChats: {},
            chats: [
              {
                chatId,
                title: `记录${chatId.slice(-5)}`,
                origin: 'side',
                live: 'idle',
                lastActiveAt: Date.now(),
                unread: false,
                closed: false,
                tab: true,
                running: [],
                runningTotal: 0,
                finished: [],
                finishedTotal: 0,
                failedTotal: 0
              }
            ]
          }
        }
      })
    })
    const mode = (value: boolean) =>
      page.evaluate((v) => window.__store!.getState().setAgentsCompactMode(v), value)
    await mode(false)
    await withLocalBots(page, ['Review', 'Writer'], async (bots) => {
      const list = page.locator('[data-bot-sidebar-list]')
      const open = page.getByRole('button', { name: /展开 Bots|Expand Bots/i })
      await expect(list.or(open).filter({ visible: true }).first()).toBeVisible()
      if (await open.isVisible()) {
        await open.click()
      }
      const [review, writer] = bots.map(({ id }) => {
        const row = list.locator(`[data-bot-sidebar-entry="local/${id}"]`)
        return {
          button: row.locator('[data-worktree-card-surface] [aria-expanded]').first(),
          chat: row.getByText(`记录${id.slice(-5)}`, { exact: true })
        }
      })
      async function verify(a: boolean, b: boolean) {
        for (const [item, shown] of [
          [review, a],
          [writer, b]
        ] as const) {
          await expect(item.button).toBeVisible()
          await expect(item.button).toHaveAttribute('aria-expanded', String(shown))
          await (shown ? expect(item.chat).toBeVisible() : expect(item.chat).toHaveCount(0))
        }
        return `Review 的聊天${a ? '展开' : '收起'}，Writer 的聊天${b ? '展开' : '收起'}。`
      }
      const proof = await evidence(page, info)
      try {
        await proof.check(
          first,
          '只有 Review 的聊天可见。',
          list,
          async () => {
            await verify(true, true)
            await writer.button.click()
            return verify(true, false)
          },
          ['M123/compact/fold']
        )
        await proof.check(
          compact,
          '两位助手的聊天都收起。',
          list,
          async () => {
            await mode(true)
            return verify(false, false)
          },
          ['M123/compact/expand']
        )
        await proof.check(
          expand,
          '只有 Writer 的聊天可见。',
          list,
          async () => {
            await writer.button.click()
            return verify(false, true)
          },
          ['M123/compact/expand']
        )
        await proof.check(
          restore,
          '恢复为 Review 展开、Writer 收起。',
          list,
          async () => {
            await mode(false)
            return verify(true, false)
          },
          ['M123/compact/restore']
        )
      } finally {
        await proof.close()
      }
    })
  }
)
