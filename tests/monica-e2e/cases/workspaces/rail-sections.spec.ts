import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { evidence } from '../../support/evidence'
import { pointNotes } from '../../support/point-notes'
import { prepareReveal, revealTest as test } from '../../support/reveal-current'

const order = '查看固定区、版本目录与普通项目'
const drag = '把 Bots 标题拖到项目标题上'
const tools = '在窄栏打开长名称项目的操作菜单'
const fold = '收起长名称项目'
const expand = '再次展开长名称项目'

test(
  'M036-11 · 固定区和普通项目之间显示版本目录，拖动 Bots 后长项目名仍可操作和收放',
  {
    annotation: [
      ...pointNotes('M036', {
        'sections/order': order,
        'sections/bots': [order, drag],
        'sections/narrow': [tools, fold, expand]
      }),
      {
        type: '场景',
        description: '在按项目分组的窄栏中查看分区，调整 Bots 顺序后操作长名称项目。'
      },
      { type: '环境', description: '本机工作树' },
      {
        type: '前提',
        description:
          '列表宽 220 像素，长名称项目有普通主工作区和固定的季度计划，允许重复显示固定项。'
      },
      { type: '范围', description: '仅查当前主窗口的分区顺序、标题裁切与展开，未验跨窗口和重启。' }
    ]
  },
  async ({ workbenchPage: page, seededRepoPath }, info) => {
    const name = '跨项目协同研发与版本验收'.repeat(5)
    const ids = await page.evaluate(async (displayName) => {
      const state = window.__store!.getState()
      const id = state.activeRepoId
      if (!id) {
        throw new Error('没有当前项目')
      }
      const main = state.worktreesByRepo[id].find((tree) => tree.isMainWorktree)
      if (!main) {
        throw new Error('没有主工作区')
      }
      await state.updateRepo(id, { displayName })
      state.setGroupBy('repo')
      state.setSidebarWidth(220)
      return { id, main: main.id }
    }, name)
    const ui = await prepareReveal(page, seededRepoPath, true)
    const sidebar = ui.sidebar
    const bots = sidebar.locator('[data-sidebar-section-header="bots"]')
    const projects = sidebar.locator('[data-sidebar-section-header="projects"]')
    const pinned = sidebar.locator('[data-workspace-pin-drop-target][aria-expanded]')
    const version = sidebar.locator('[data-workbench-version-section]')
    const header = sidebar.locator('[data-repo-header-id][aria-expanded]').filter({ hasText: name })
    const main = sidebar.locator(`[role=option][data-worktree-id="${ids.main}"]`)
    const action = header
      .locator('xpath=ancestor::*[@data-worktree-virtual-row][1]')
      .locator('[data-repo-header-actions-menu-trigger]')
    const proof = await evidence(page, info)
    const narrow = ['M036/sections/narrow']
    async function sections(projectsFirst: boolean) {
      await expect(bots).toBeVisible()
      await expect(projects).toBeVisible()
      await expect
        .poll(async () => {
          const a = await bots.boundingBox()
          const b = await projects.boundingBox()
          return a && b ? a.y > b.y : null
        })
        .toBe(projectsFirst)
      await expect
        .poll(() => page.evaluate(() => window.__store!.getState().sidebarProjectsFirst))
        .toBe(projectsFirst)
      return `Bots 纵坐标 ${(await bots.boundingBox())?.y}，项目区纵坐标 ${(await projects.boundingBox())?.y}。`
    }
    try {
      await ui.prepare()
      await proof.check(
        order,
        'Bots 在项目区之前，已固定在版本目录之前，普通项目在版本目录之后。',
        sidebar,
        async () => {
          const top = await sections(false)
          await expect(main).toBeInViewport()
          const ys: number[] = []
          for (const item of [pinned, version, header, main]) {
            await expect(item).toBeInViewport()
            ys.push(await item.evaluate((el) => el.getBoundingClientRect().top))
          }
          expect(ys.every((y, i) => !i || y > ys[i - 1])).toBe(true)
          return `${top}已固定、版本、项目及主工作区纵坐标依次为 ${ys.join('、')}。`
        },
        ['M036/sections/order', 'M036/sections/bots']
      )
      await proof.check(
        drag,
        '项目区移到 Bots 上方，主工作区仍可见。',
        sidebar,
        async () => {
          const start = bots.locator('button[aria-expanded]').first()
          await start.hover()
          const dest = await projects.boundingBox()
          if (!dest) {
            throw new Error('没有可拖入的项目标题')
          }
          await page.mouse.down()
          try {
            await page.mouse.move(dest.x + 24, dest.y + dest.height / 2, { steps: 18 })
          } finally {
            await page.mouse.up()
          }
          const observed = await sections(true)
          await expect(main).toBeInViewport()
          return observed
        },
        ['M036/sections/bots']
      )
      const menu = page.getByRole('menu')
      await proof.check(
        tools,
        '名称显示省略号，项目操作菜单可打开。',
        menu,
        async () => {
          await expect(header).toHaveAttribute('aria-expanded', 'true')
          const label = header.getByText(name, { exact: true })
          const width = await label.evaluate((el) => ({
            available: el.clientWidth,
            full: el.scrollWidth,
            overflow: getComputedStyle(el).overflowX,
            ellipsis: getComputedStyle(el).textOverflow
          }))
          expect(width.available).toBeGreaterThan(0)
          expect(width.available).toBeLessThan(220)
          expect(width.full).toBeGreaterThan(width.available)
          expect(width).toMatchObject({ overflow: 'hidden', ellipsis: 'ellipsis' })
          await header.hover()
          await expect(action).toHaveAttribute('aria-label', new RegExp(name))
          await action.click()
          await expect(menu.getByRole('menuitem').first()).toBeVisible()
          return `标题需要 ${width.full} 像素，可用 ${width.available} 像素，显示省略号，菜单已打开。`
        },
        narrow
      )
      await page.keyboard.press('Escape')
      await expect(menu).toBeHidden()
      await proof.check(
        fold,
        '主工作区收起，独立的固定区和版本目录保留。',
        sidebar,
        async () => {
          await header.click({ position: { x: 12, y: 12 } })
          await expect(header).toHaveAttribute('aria-expanded', 'false')
          await expect(main).toBeHidden()
          await expect(pinned).toBeVisible()
          await expect(version).toBeVisible()
          return '长名称项目已折叠，主工作区隐藏，已固定与版本区仍显示。'
        },
        narrow
      )
      await proof.check(
        expand,
        '同一项目的主工作区重新出现。',
        sidebar,
        async () => {
          await header.click({ position: { x: 12, y: 12 } })
          await expect(header).toHaveAttribute('aria-expanded', 'true')
          await expect(main).toBeInViewport()
          return '长名称项目已展开，原主工作区恢复。'
        },
        narrow
      )
    } finally {
      await proof.close()
    }
  }
)
