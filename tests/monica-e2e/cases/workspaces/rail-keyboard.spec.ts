import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { evidence, test } from '../../support/evidence'
import { navigationLayout } from '../../support/sidebar-layout'
import { notes } from '../../support/version-projects'

const keyboard = '从版本工作区连续按 Tab，逐项查看活动及后续按钮的图标和提示'

test(
  'M036-16 · 按 Tab 依次查看其余导航按钮，提示随焦点切换，图标与标志同轴',
  notes(
    'M036',
    { 'railAlignment/keyboard': keyboard },
    '在展开工作区列表的主窗中仅用键盘遍历左栏后续按钮。',
    'Windows 自绘标题栏，隔离配置开启应用栏和活动中心。',
    '从活动到最后一项工具逐项量取图标，核对焦点与可见提示的关联。未验其他窗口。'
  ),
  async ({ workbenchPage: page }, info) => {
    test.skip(process.platform !== 'win32', '检查 Windows 自绘标题栏')
    const nav = await navigationLayout(page)
    await nav.left()
    const proof = await evidence(page, info)
    try {
      const buttons = nav.rail.getByRole('button')
      const logo = page.locator('.workbench-titlebar-logo')
      await proof.check(
        keyboard,
        '逐项获得键盘焦点并显示该按钮的提示，图标均为 20 × 20，中心与标志同轴。',
        nav.rail,
        async () => {
          await expect(logo).toBeInViewport()
          const axis = await logo.evaluate((el) => {
            const rect = el.getBoundingClientRect()
            return rect.left + rect.width / 2
          })
          await page.mouse.move(400, 180)
          await nav.workspace.focus()
          await expect(buttons.nth(1)).toBeFocused()
          await expect(buttons.nth(2)).toHaveAttribute('data-app-rail-item', 'activity')
          const board = await page.evaluate(
            async () => (await window.api.settings.get()).workspaceBoardAvailable !== false
          )
          await expect(buttons).toHaveCount(board ? 13 : 12)
          const labels = [
            /活动|Activity/i,
            /项目总览/,
            /全部任务（含未入计划）/,
            /自动化/,
            /知识库/,
            /自定义|Customize/i,
            /显示当前项|Reveal current/i,
            ...(board ? [/工作区板|Workspace board/i] : []),
            /远程主机连接状态|Remote host connection status/i,
            /设置|Settings/i,
            /帮助|Help/i
          ]
          const count = await buttons.count()
          const observed = []
          for (let i = 2; i < count; i++) {
            const button = buttons.nth(i)
            await page.keyboard.press('Tab')
            await expect(button).toBeFocused()
            await expect(button).toHaveAttribute('aria-describedby', /.+/)
            const hint = page
              .locator('[data-slot=tooltip-content]:visible')
              .filter({ hasText: labels[i - 2] })
            await expect(hint).toBeInViewport()
            const id = await hint.locator('[role=tooltip]').getAttribute('id')
            expect(id).toBeTruthy()
            await expect
              .poll(async () => (await button.getAttribute('aria-describedby'))?.split(/\s+/))
              .toContain(id)
            const text = (await hint.innerText()).trim()
            expect(text).toMatch(labels[i - 2])
            const icon = await button.locator(':scope > svg').boundingBox()
            expect(icon, text).toMatchObject({ width: 20, height: 20, x: axis - 10 })
            observed.push(text)
          }
          return `按 Tab 依次读到「${observed.join('」、「')}」，各图标宽高均为 20，中心横坐标 ${axis}。`
        },
        ['M036/railAlignment/keyboard']
      )
    } finally {
      await proof.close()
    }
  }
)
