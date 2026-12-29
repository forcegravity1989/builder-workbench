import type { Locator } from '@playwright/test'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { evidence } from '../../support/evidence'
import { pointNotes } from '../../support/point-notes'
import { projectTest as test } from '../../support/project-links'
import { navigationLayout } from '../../support/sidebar-layout'

const size = '对照窗口标志查看左栏按钮'
const hover = '鼠标悬停项目墙'
const focus = '从项目墙按 Tab 移至版本工作区'
const start = '在窄底栏查看项目墙和右侧工具'
const right = '悬停底栏右侧渐隐区'
const left = '悬停底栏左侧渐隐区'
const tab = '从项目墙连续按 Tab 直至帮助'

async function box(target: Locator) {
  const rect = await target.boundingBox()
  if (!rect) {
    throw new Error('未找到可量取位置的按钮或导航区域')
  }
  return { ...rect, right: rect.x + rect.width, center: rect.x + rect.width / 2 }
}

test(
  'M036-04 · 左栏图标对齐窗口标志，切到窄底栏后用鼠标和键盘找回帮助',
  {
    annotation: [
      ...pointNotes('M036', {
        'icons/size': size,
        'icons/hover': hover,
        'icons/focus': focus,
        'overflow/edge': [start, right, left],
        'overflow/tab': [left, tab]
      }),
      { type: '场景', description: '查看左栏尺寸与提示，关闭应用栏后在窄底栏找回被挡住的帮助。' },
      { type: '环境', description: '本机工作树' },
      { type: '前提', description: 'Windows 自绘标题栏有 Monica 标志，工作区列表宽 220 像素。' },
      {
        type: '范围',
        description: '核对主窗内置图标，提示抽查项目墙与版本工作区。未验其他平台和窗口。'
      }
    ]
  },
  async ({ workbenchPage: page }, info) => {
    await page.evaluate(() => window.__store!.getState().setSidebarWidth(220))
    const ui = await navigationLayout(page)
    const proof = await evidence(page, info)
    const tooltip = page.locator('[data-slot="tooltip-content"]:visible')
    const tool = page.getByRole('button', { name: /^(显示当前项|Reveal current)$/i })
    const help = ui.footer.getByRole('button', { name: /^(帮助|Help)$/i })
    const edge = ['M036/overflow/edge']
    const keyboard = ['M036/overflow/tab']
    try {
      await proof.check(
        size,
        '按钮为 40 × 40，内置图标为 18 × 18，与标志同轴。',
        ui.rail,
        async () => {
          const logo = page.locator('img.workbench-titlebar-logo')
          await expect(logo).toBeInViewport()
          const axis = (await box(logo)).center
          const board = await page.evaluate(
            async () => (await window.api.settings.get()).workspaceBoardAvailable !== false
          )
          const named = (name: RegExp) => ui.rail.getByRole('button', { name })
          const native = (id: string) => ui.rail.locator(`button[data-app-rail-item="${id}"]`)
          const buttons = [
            ui.wall,
            ui.workspace,
            native('activity'),
            named(/^项目总览$/),
            named(/^(任务|Tasks)$/i),
            named(/^自动化$/),
            named(/^知识库$/),
            native('customize'),
            native('revealCurrent'),
            ...(board ? [native('workspaceBoard')] : []),
            named(/^(远程主机连接状态|Remote host connection status)$/i),
            named(/^(设置|Settings)$/i),
            named(/^(帮助|Help)$/i)
          ]
          await expect(ui.rail.getByRole('button')).toHaveCount(buttons.length)
          const measured = []
          for (const button of buttons) {
            await expect(button).toBeVisible()
            const hit = await box(button)
            expect([hit.width, hit.height]).toEqual([40, 40])
            expect(Math.abs(hit.center - axis)).toBeLessThan(1)
            const icon = button.locator(':scope > svg')
            await expect(icon).toHaveCount(1)
            const glyph = await box(icon)
            expect([glyph.width, glyph.height]).toEqual([18, 18])
            expect(Math.abs(glyph.center - axis)).toBeLessThan(1)
            measured.push(glyph.center)
          }
          return `标志中心横坐标 ${axis}，${measured.length} 个按钮均为 40 × 40，图标 18 × 18，中心横坐标 ${measured.join('、')}。`
        },
        ['M036/icons/size']
      )
      await proof.check(
        hover,
        '浮出项目墙提示。',
        tooltip,
        async () => {
          await ui.wall.hover()
          await expect(tooltip).toContainText('项目墙')
          return '项目墙按钮旁出现项目墙提示。'
        },
        ['M036/icons/hover']
      )
      await proof.check(
        focus,
        '版本工作区获得焦点，显示对应提示。',
        tooltip,
        async () => {
          await page.mouse.move(400, 180)
          await expect(tooltip).toBeHidden()
          await ui.wall.focus()
          await page.keyboard.press('Tab')
          await expect(ui.workspace).toBeFocused()
          await expect(tooltip).toContainText('版本工作区')
          return '键盘焦点在版本工作区，出现版本工作区提示。'
        },
        ['M036/icons/focus']
      )
      await proof.check('收起工作区列表', '独立栏保留项目墙。', ui.rail, ui.close)
      await proof.check(
        '展开列表并关闭应用栏后返回',
        '列表底部出现导航和右侧工具。',
        ui.footer,
        ui.bottom
      )
      const strip = await box(ui.footer)
      const fixed = await box(tool)
      const toolbar = ui.footer.locator('..')
      const position = () => ui.footer.evaluate((el) => el.scrollLeft)
      async function observe(atEnd: boolean) {
        const visible = atEnd ? help : ui.wall
        await expect(visible).toBeInViewport({ ratio: 0.99 })
        await expect(ui.footer).toHaveAttribute(atEnd ? 'data-fade-left' : 'data-fade-right', '')
        await expect(ui.footer).not.toHaveAttribute(
          atEnd ? 'data-fade-right' : 'data-fade-left',
          ''
        )
        const target = await box(visible)
        expect(target.x).toBeGreaterThanOrEqual(strip.x)
        expect(target.right).toBeLessThanOrEqual(strip.right)
        expect((await box(help)).right > strip.right).toBe(!atEnd)
        expect(await box(tool)).toEqual(fixed)
        expect(fixed.x).toBeGreaterThanOrEqual(strip.right)
        const centers = await toolbar.getByRole('button').evaluateAll((buttons) =>
          buttons.map((btn) => {
            const b = btn.getBoundingClientRect()
            return b.top + b.height / 2
          })
        )
        expect(Math.max(...centers) - Math.min(...centers)).toBeLessThan(1)
        const offset = await position()
        if (atEnd) {
          expect(offset).toBeGreaterThan(0)
        } else {
          expect(offset).toBe(0)
        }
        return `横向滚动 ${offset} 像素，${atEnd ? '帮助完整露出' : '项目墙完整露出，帮助被遮挡'}，${centers.length} 个按钮同排，显示当前项横坐标 ${fixed.x}。`
      }
      await proof.check(
        start,
        '只有右侧渐隐，帮助被遮挡，右侧工具在同一行。',
        toolbar,
        () => observe(false),
        edge
      )
      await proof.check(
        right,
        '帮助完整露出，只有左侧渐隐，右侧工具不动。',
        toolbar,
        async () => {
          await page.mouse.move(strip.right - 4, strip.y + strip.height / 2)
          return observe(true)
        },
        edge
      )
      await proof.check(
        left,
        '项目墙重新完整露出，帮助再次被遮挡。',
        toolbar,
        async () => {
          await page.mouse.move(strip.x + 4, strip.y + strip.height / 2)
          return observe(false)
        },
        [...edge, ...keyboard]
      )
      await proof.check(
        tab,
        '帮助获得焦点并完整露出，右侧工具不动。',
        toolbar,
        async () => {
          await page.mouse.move(400, 180)
          await ui.wall.focus()
          await expect(ui.wall).toBeFocused()
          const limit = await ui.footer.getByRole('button').count()
          for (let i = 0; i < limit; i++) {
            await page.keyboard.press('Tab')
            await expect(ui.footer.locator('button:focus')).toHaveCount(1)
            if (await help.evaluate((button) => button.matches(':focus-visible'))) {
              break
            }
          }
          await expect(help).toBeFocused()
          return `帮助获得焦点。${await observe(true)}`
        },
        keyboard
      )
    } finally {
      await proof.close()
    }
  }
)
