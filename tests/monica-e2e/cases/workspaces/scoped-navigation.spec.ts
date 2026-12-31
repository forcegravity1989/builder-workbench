import { waitForTerminalOutput } from '../../../e2e/terminal/layout/terminal-pane-operations'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import {
  claimNewWindow,
  closeWindowByKey,
  waitForTabWindowPage,
  createTerminalTabAndEcho
} from '../../../e2e/golden-journeys/multi-window/multi-window-golden-steps'
import { prepareCard } from '../../support/card'
import { test, evidence } from '../../support/evidence'
import { notes } from '../../support/version-projects'
import { navigationLayout } from '../../support/sidebar-layout'

const workspace = '单独打开审阅草稿工作区'
const tab = '将主工作树中新建的终端标签移入独立窗口'
test(
  'M036-13 · 单工作区和独立终端标签窗口都不显示主窗口的全局导航',
  notes(
    'M036',
    { 'windows/workspace': workspace, 'windows/tab': tab },
    '保持主窗应用栏开启，分别弹出工作区和终端标签。',
    '隔离项目有主工作树和审阅草稿，Windows 主窗口有左栏。',
    '通过原生窗口分配入口开窗，核对真实子窗口及主窗口对照，不验拖拽分离和 Bot。'
  ),
  async ({ workbenchPage: page, seededRepoPath, electronApp: app }, info) => {
    const nav = await navigationLayout(page)
    const { card, main } = await prepareCard(page, seededRepoPath)
    const draft = (await card.getAttribute('data-worktree-id'))!
    const primary = (await main.getAttribute('data-worktree-id'))!
    const first = await evidence(page, info)
    try {
      await first.check('核对主窗口', '项目墙和版本工作区都在独立栏。', nav.rail, nav.left)
    } finally {
      await first.close()
    }
    for (const kind of ['workspace', 'tab'] as const) {
      const tree = kind === 'workspace' ? draft : primary
      const terminal =
        kind === 'tab' ? await createTerminalTabAndEcho(page, tree, 'scope-tab', '-ok') : null
      const key = await claimNewWindow(
        page,
        terminal
          ? { kind: 'tab', hostId: 'local', workspaceKey: tree, tabId: terminal.unifiedTabId }
          : { kind: 'workspace', hostId: 'local', workspaceKey: tree }
      )
      try {
        const child = await waitForTabWindowPage(app, key)
        const proof = await evidence(child, info)
        try {
          await proof.check(
            kind === 'workspace' ? workspace : tab,
            '子窗有移回入口，显示指定内容，没有全局栏或底部导航。主窗仍显示项目墙入口。',
            child.locator('body'),
            async () => {
              await expect(child.getByTestId('titlebar-move-back')).toBeVisible()
              await (terminal
                ? waitForTerminalOutput(child, 'scope-tab-ok', 20000)
                : expect(child.locator('[data-scoped-window-sidebar]')).toBeVisible())
              await expect
                .poll(() => child.evaluate(() => window.__store!.getState().activeWorktreeId))
                .toBe(tree)
              await expect(
                child.locator(
                  '[data-workbench-rail],.workbench-footer-viewport,[aria-label="Monica 导航"]'
                )
              ).toHaveCount(0)
              await expect(nav.wall).toBeInViewport()
              return `${terminal ? '终端标签' : '审阅草稿'}已独立显示，主窗口仍有项目墙，子窗全局导航数量为零。`
            },
            [`M036/windows/${kind}`]
          )
        } finally {
          await proof.close()
        }
      } finally {
        await closeWindowByKey(app, key)
      }
    }
  }
)
