import { expectListOnRailPage, prepareRailPages } from '../../support/rail-visibility'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { evidence } from '../../support/evidence'
import { pointNotes } from '../../support/point-notes'
import { projectTest as test } from '../../support/project-links'
import { navigationLayout } from '../../support/sidebar-layout'

const original = '在版本工作区查看展开列表的分隔线与历史按钮'
const hide = '收起版本工作区列表'
const show = '重新展开版本工作区列表'
const visit = '从当前工作区打开项目总览'
const back = '点击标题栏返回'
const forward = '点击标题栏前进'

test(
  'M036-10 · 收放列表检查分隔线，从项目总览返回原工作区再前进仍是同一项目',
  {
    annotation: [
      ...pointNotes('M036', {
        'frame/workspace': [original, hide, show],
        'frame/global': [show, visit],
        'frame/history': [original, hide, show, visit, back, forward]
      }),
      { type: '场景', description: '收放工作区列表，进入项目总览，用标题栏的返回和前进往返。' },
      { type: '环境', description: '本机工作树' },
      { type: '前提', description: 'Windows 主窗显示应用栏、临时项目和当前主工作区。' },
      {
        type: '范围',
        description: '核对项目总览与工作区的历史、主机和边框。未检查跨主机、看板或其他页面。'
      }
    ]
  },
  async ({ workbenchPage: page }, info) => {
    await prepareRailPages(page)
    const ui = await navigationLayout(page)
    const proof = await evidence(page, info)
    const list = page.locator('[data-worktree-sidebar-container]')
    const card = page.locator('[data-workspace-shell-content]')
    const toggle = page.getByRole('button', { name: /^(切换侧边栏|Toggle sidebar)$/i })
    const previous = page
      .locator('.sidebar-toggle-compact')
      .and(page.getByRole('button', { name: /^(返回|Go back)$/i }))
    const next = page
      .locator('.sidebar-toggle-compact')
      .and(page.getByRole('button', { name: /^(前进|Go forward)$/i }))
    const overview = ui.rail.getByRole('button', { name: '项目总览', exact: true })
    const title = page.getByRole('heading', { name: '总览', exact: true, level: 1 })
    const selected = list.locator('[role=option][aria-current="page"]')
    const source = await page.evaluate(() => {
      const { activeWorktreeId, activeRepoId } = window.__store!.getState()
      if (!activeRepoId || !activeWorktreeId) {
        throw new Error('未找到当前项目或工作区')
      }
      return { repoId: activeRepoId, tree: activeWorktreeId }
    })
    async function workspace() {
      await expect(ui.workspace).toHaveAttribute('aria-current', 'page')
      await expect(selected).toHaveAttribute('data-worktree-id', source.tree)
      await expect(selected).toBeInViewport()
    }
    async function globalPage() {
      await expect(title).toBeInViewport()
      await expect(overview).toHaveAttribute('aria-current', 'page')
      await expect
        .poll(() => page.evaluate(() => window.__store!.getState().workbenchProjectPage))
        .toMatchObject({
          kind: 'project-overview',
          options: { repoId: source.repoId, hostId: 'local' }
        })
    }
    async function positions() {
      await expect(previous).toBeInViewport()
      await expect(next).toBeInViewport()
      return Promise.all(
        [previous, next].map((button) => button.evaluate((el) => el.getBoundingClientRect().x))
      )
    }
    const initial = await positions()
    expect(initial[1]).toBeGreaterThan(initial[0])
    async function geometry(open: boolean, compact = false) {
      if (open) {
        await expect(list).toBeVisible()
        await expect(list).toBeInViewport()
      } else if (compact) {
        await expect(list).toBeHidden()
      } else {
        await expectListOnRailPage(list)
      }
      const border = await card.evaluate((el) => {
        const edge = (style: CSSStyleDeclaration) =>
          style.borderLeftStyle === 'solid' && style.borderLeftColor !== 'rgba(0, 0, 0, 0)'
            ? Number.parseFloat(style.borderLeftWidth)
            : 0
        const after = getComputedStyle(el, '::after')
        return {
          x: el.getBoundingClientRect().left,
          width: edge(getComputedStyle(el)) + (after.content === 'none' ? 0 : edge(after))
        }
      })
      const rail = await ui.rail.evaluate((el) => ({
        x: el.getBoundingClientRect().right,
        shadow: getComputedStyle(el).boxShadow,
        width: Number.parseFloat(getComputedStyle(el).borderRightWidth)
      }))
      expect(rail.width).toBe(0)
      expect(border.width).toBe(1)
      if (open) {
        expect(rail.shadow).toContain('inset')
        expect(rail.shadow).toContain('-1px')
        expect(border.x).toBeGreaterThan(rail.x + 100)
      } else {
        expect(rail.shadow).toBe('none')
        expect(Math.abs(border.x - rail.x)).toBeLessThanOrEqual(1)
      }
      const current = await positions()
      for (const [index, x] of current.entries()) {
        if (compact) {
          expect(x).toBeLessThan(initial[index])
        } else {
          expect(Math.abs(x - initial[index])).toBeLessThanOrEqual(1)
        }
      }
      return `内容左边框 ${border.width} 像素，应用栏右缘 ${rail.x}，内容左缘 ${border.x}，应用栏分隔线${rail.shadow === 'none' ? '隐藏' : '可见'}，返回和前进横坐标 ${current.join('、')}。`
    }
    const history = ['M036/frame/history']
    const folded = ['M036/frame/workspace', ...history]
    const adjacent = 'M036/frame/global'
    try {
      await proof.check(
        original,
        '当前工作区可见，应用栏和列表之间有分隔线。',
        ui.rail,
        async () => {
          await workspace()
          return geometry(true)
        },
        folded
      )
      await proof.check(
        hide,
        '应用栏紧贴内容，仅留内容左边框，历史按钮左移。',
        ui.rail,
        async () => {
          await toggle.click()
          await expect(ui.workspace).toHaveAttribute('aria-current', 'page')
          return geometry(false, true)
        },
        folded
      )
      await proof.check(
        show,
        '原工作区、分隔线与历史按钮位置恢复。',
        ui.rail,
        async () => {
          await toggle.click()
          await workspace()
          return geometry(true)
        },
        [...folded, adjacent]
      )
      await proof.check(
        visit,
        '原项目总览紧贴应用栏，只留内容左边框，历史按钮位置不变。',
        title,
        async () => {
          await overview.click()
          await globalPage()
          await expect(previous).toBeEnabled()
          return `总览为当前本机项目。${await geometry(false)}`
        },
        [...history, adjacent]
      )
      await proof.check(
        back,
        '原工作区重新选中，前进按钮可用。',
        selected,
        async () => {
          await previous.click()
          await workspace()
          await expect(next).toBeEnabled()
          return `已选中原主工作区。${await geometry(true)}`
        },
        history
      )
      await proof.check(
        forward,
        '回到同一台主机上的原项目总览。',
        title,
        async () => {
          await next.click()
          await globalPage()
          await expect(next).toBeDisabled()
          return `已恢复本机原项目总览。${await geometry(false)}`
        },
        history
      )
    } finally {
      await proof.close()
    }
  }
)
