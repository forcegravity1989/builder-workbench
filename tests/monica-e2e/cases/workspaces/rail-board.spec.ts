import { expectListOnRailPage, prepareRailPages } from '../../support/rail-visibility'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { evidence } from '../../support/evidence'
import { pointNotes } from '../../support/point-notes'
import { projectTest as test } from '../../support/project-links'
import { navigationLayout } from '../../support/sidebar-layout'

const wall = '展开右侧栏后从应用栏进入项目墙'
const open = '在项目墙按 Ctrl Shift Alt J 打开工作区板'
const close = '关闭工作区板，收起右侧栏再打开工作区板'
const global = '关闭应用栏，从底栏进入项目墙再用相同快捷键打开工作区板'

test(
  'M036-12 · 全局页用快捷键打开工作区板，宽屏只为可见的终端右侧栏留位',
  {
    annotation: [
      ...pointNotes('M036', {
        'frame/board': [wall, open],
        'frame/right': [open, close, global]
      }),
      {
        type: '场景',
        description: '先在独立栏模式从项目墙打开工作区板，再对照终端收起右侧栏、底栏项目墙的板宽。'
      },
      { type: '环境', description: '本机工作树' },
      {
        type: '前提',
        description: 'Windows 宽屏，旧配置可用工作区板，绑定快捷键 Ctrl Shift Alt J。'
      },
      {
        type: '范围',
        description: '仅验本机终端与项目墙，不含原生会话、计划、验收、版本总览或版本任务。'
      }
    ]
  },
  async ({ workbenchPage: page, electronApp }, info) => {
    await prepareRailPages(page)
    const ui = await navigationLayout(page)
    const win = await electronApp.browserWindow(page)
    await win.evaluate((window) => window.setContentSize(2100, 1000))
    await expect.poll(() => page.evaluate(() => innerWidth)).toBeGreaterThanOrEqual(2000)
    const button = ui.rail.locator('[data-app-rail-item="workspaceBoard"]')
    await expect(button).toBeInViewport()
    await page.evaluate(() =>
      window.__store!.getState().setKeybindingOverride('workspace.openBoard', ['Mod+Alt+Shift+J'])
    )
    const toggle = page.getByRole('button', { name: /^(切换右侧边栏|Toggle right sidebar)$/i })
    const right = page.locator('[data-right-sidebar-open]')
    const sheet = page.locator('[data-workspace-board-sheet]')
    const heading = page.getByRole('heading', { name: /^项目墙/ })
    const list = page.locator('[data-worktree-sidebar-container]')
    const press = () => page.keyboard.press('Control+Alt+Shift+j')
    const proof = await evidence(page, info)
    async function measure(docked: boolean) {
      await expect(sheet).toBeInViewport()
      await expect(list).toBeInViewport()
      await (docked ? expect(right) : expect(right).not).toBeInViewport()
      const read = async () => {
        const edge = docked
          ? await right.evaluate((el) => el.getBoundingClientRect().x)
          : await page.evaluate(() => innerWidth)
        const left = await page
          .locator('[data-app-left-column]')
          .evaluate((el) => el.getBoundingClientRect().right)
        const bounds = await sheet.evaluate((el) => {
          const { x, width, right } = el.getBoundingClientRect()
          return { x, width, right }
        })
        return { edge, left, ...bounds }
      }
      await expect
        .poll(async () => {
          const { edge, left, x, right } = await read()
          return Math.max(Math.abs(edge - right), Math.abs(left - x))
        })
        .toBeLessThanOrEqual(1)
      const bounds = await read()
      expect(bounds.width).toBeGreaterThan(1294)
      return `板宽 ${bounds.width} 像素，左缘 ${bounds.x} 对齐列表右缘 ${bounds.left}，右缘 ${bounds.right} 对齐${docked ? '右侧栏左缘' : '窗口右缘'} ${bounds.edge}。`
    }
    try {
      await proof.check(
        wall,
        '工作区右侧栏已展开，进入项目墙后列表与板入口隐藏。',
        heading,
        async () => {
          if (!(await right.isVisible())) {
            await toggle.click()
          }
          await expect(right).toBeInViewport()
          await ui.wall.click()
          await expect(heading).toBeInViewport()
          await expectListOnRailPage(list)
          await expect(button).toHaveCount(0)
          await expect(sheet).toBeHidden()
          return '进入项目墙前右侧栏可见，进入后工作区列表与板入口隐藏。'
        },
        ['M036/frame/board']
      )
      await proof.check(
        open,
        '返回原生工作区并展开列表，板止于右侧栏。',
        sheet,
        async () => {
          await press()
          await expect(ui.workspace).toHaveAttribute('aria-current', 'page')
          await expect
            .poll(() => page.evaluate(() => window.__store!.getState().activeView))
            .toBe('terminal')
          await expect(button).toHaveAttribute('aria-pressed', 'true')
          return measure(true)
        },
        ['M036/frame/board', 'M036/frame/right']
      )
      await proof.check(
        close,
        '仍在工作区，板铺到窗口右缘。',
        sheet,
        async () => {
          await button.click()
          await expect(sheet).toBeHidden()
          await toggle.click()
          await expect(right).toHaveCount(0)
          await button.click()
          return measure(false)
        },
        ['M036/frame/right']
      )
      await button.click()
      await expect(sheet).toBeHidden()
      await toggle.click()
      await expect(right).toBeInViewport()
      await ui.close()
      await ui.bottom()
      await proof.check(
        global,
        '项目墙保持可见，板铺到窗口右缘。',
        sheet,
        async () => {
          await ui.wall.click()
          await expect(heading).toBeInViewport()
          await expect(sheet).toBeHidden()
          await press()
          const result = await measure(false)
          await expect(ui.wall).toHaveAttribute('aria-current', 'page')
          await expect(heading).toBeVisible()
          return `项目墙仍是当前页。${result}`
        },
        ['M036/frame/right']
      )
    } finally {
      await proof.close()
    }
  }
)
