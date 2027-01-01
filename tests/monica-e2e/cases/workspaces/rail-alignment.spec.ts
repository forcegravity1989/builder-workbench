import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { evidence, test } from '../../support/evidence'
import { navigationLayout } from '../../support/sidebar-layout'
import { notes } from '../../support/version-projects'

const align = '查看左侧导航、当前页标记和标题栏标志'
const hover = '悬停项目墙，查看按钮底色和工具提示'
const switchOff = '在设置关闭应用栏，再看标题栏标志和应用菜单'
const conditions = ['M036/railAlignment/layout']

test(
  'M036-14 · 左侧导航图标对齐标题栏标志，关闭应用栏后标志和菜单不移位',
  notes(
    'M036',
    { 'railAlignment/layout': [align, hover, switchOff] },
    '在版本工作区核对上下两组按钮、项目墙分隔线和标题栏，再改到底部导航。',
    'Windows 自绘标题栏，隔离配置启用了应用栏和活动中心。保持窗口和缩放不变。',
    '测量实际界面的 CSS 像素及悬停提示。未检查键盘聚焦、状态栏或系统原生标题栏。'
  ),
  async ({ workbenchPage: page }, info) => {
    test.skip(process.platform !== 'win32', '检查 Windows 自绘标题栏')
    const nav = await navigationLayout(page)
    const logo = page.locator('.workbench-titlebar-logo')
    const menu = page.getByRole('button', { name: /^(应用菜单|Application menu)$/i })
    const title = async () => {
      await expect(logo).toBeInViewport()
      await expect(menu).toBeInViewport()
      const mark = await logo.boundingBox()
      const area = await logo.locator('..').boundingBox()
      const button = await menu.boundingBox()
      if (!area || !mark || !button) {
        throw new Error('标题栏缺少可测量的标志或菜单')
      }
      expect(area).toMatchObject({ x: 0, width: 40 })
      expect(mark).toMatchObject({ x: 10, width: 20 })
      expect(mark.height).toBeGreaterThan(0)
      expect(button.x).toBeGreaterThanOrEqual(area.x + area.width)
      const viewport = await page.evaluate(() => [innerWidth, innerHeight, devicePixelRatio])
      return { mark, button, viewport }
    }
    const proof = await evidence(page, info)
    try {
      await nav.left()
      const initial = await title()
      await proof.check(
        align,
        '左栏宽 40，按钮 24 × 24，图标宽高 20 且与标志同轴。两组按钮间距各为 16，分隔线居中，当前项竖线贴左且高 24。',
        nav.rail,
        async () => {
          await expect(nav.workspace).toHaveAttribute('aria-current', 'page')
          const rows = await nav.rail.evaluate((rail) => {
            const bounds = rail.getBoundingClientRect()
            const lower = rail.querySelector('.workbench-navigation__utilities')!
            const upper = rail.querySelector('.workbench-navigation__destinations')!
            const line = getComputedStyle(upper, '::before')
            const dividerY =
              upper.getBoundingClientRect().bottom -
              Number.parseFloat(line.bottom) -
              Number.parseFloat(line.height) / 2
            const buttons = Array.from(rail.querySelectorAll('button'))
              .filter((button) => button.getClientRects().length)
              .map((button) => {
                const rect = button.getBoundingClientRect()
                const icon = button.querySelector(':scope > svg')?.getBoundingClientRect()
                return {
                  lower: lower.contains(button),
                  x: rect.x,
                  y: rect.y,
                  width: rect.width,
                  height: rect.height,
                  icon: icon && [icon.x + icon.width / 2, icon.width, icon.height]
                }
              })
            const selected = rail.querySelector('button[aria-current=page]')!
            const bar = getComputedStyle(selected, '::before')
            return {
              width: bounds.width,
              buttons,
              dividerY,
              lineHeight: line.height,
              lineContent: line.content,
              background: getComputedStyle(selected).backgroundColor,
              barX: selected.getBoundingClientRect().x + Number.parseFloat(bar.left),
              barHeight: bar.height,
              barContent: bar.content
            }
          })
          expect(rows.width).toBe(40)
          expect(rows.barX).toBe(0)
          expect(rows.barHeight).toBe('24px')
          expect(rows.barContent).not.toBe('none')
          expect(rows.background).not.toBe('rgba(0, 0, 0, 0)')
          expect(rows.lineHeight).toBe('1px')
          expect(rows.lineContent).not.toBe('none')
          const top = rows.buttons.filter((b) => !b.lower)
          const bottom = rows.buttons.filter((b) => b.lower)
          for (const group of [top, bottom]) {
            expect(group.length).toBeGreaterThanOrEqual(2)
            for (const [i, button] of group.entries()) {
              expect(button).toMatchObject({ x: 8, width: 24, height: 24 })
              if (i) {
                expect(button.y - group[i - 1].y - 24).toBeCloseTo(16, 1)
              }
            }
          }
          for (const button of top.slice(0, 2)) {
            expect(button.icon).toEqual([initial.mark.x + 10, 20, 20])
          }
          expect(rows.dividerY).toBeCloseTo((top[0].y + 24 + top[1].y) / 2, 1)
          return `栏宽 ${rows.width}，上方 ${top.length} 个、底部 ${bottom.length} 个按钮均为 24 × 24，组内间距 16。前两个图标中心横坐标 20，分隔线中心纵坐标 ${rows.dividerY}，当前项竖线高 ${rows.barHeight}。`
        },
        conditions
      )
      const tip = page.locator('[data-slot=tooltip-content]').filter({ hasText: '项目墙' })
      await proof.check(
        hover,
        '项目墙悬停底色覆盖 24 × 24 按钮，出现项目墙提示。',
        nav.wall,
        async () => {
          await page.mouse.move(100, 100)
          const color = () => nav.wall.evaluate((el) => getComputedStyle(el).backgroundColor)
          await expect.poll(color).toBe('rgba(0, 0, 0, 0)')
          await nav.wall.hover()
          await expect(tip).toBeVisible()
          await expect.poll(color).not.toBe('rgba(0, 0, 0, 0)')
          expect(await nav.wall.boundingBox()).toMatchObject({ width: 24, height: 24 })
          return `项目墙按钮悬停底色 ${await color()}，工具提示「${await tip.innerText()}」。`
        },
        conditions
      )
      await nav.close()
      await proof.check(
        switchOff,
        '应用栏关闭，底部导航可用，标志和菜单位置、窗口尺寸与缩放保持不变。',
        menu,
        async () => {
          await nav.bottom()
          const current = await title()
          expect(current).toEqual(initial)
          return `切换前后标志左缘均为 ${current.mark.x}，菜单左缘均为 ${current.button.x}。`
        },
        conditions
      )
    } finally {
      await proof.close()
    }
  }
)
