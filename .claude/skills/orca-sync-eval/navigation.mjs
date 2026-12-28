import { until } from './support.mjs'

export async function navigation(ctx) {
  const page = ctx.page
  const button = (name) => page.getByRole('button', { name, exact: true })
  const text = (name) => page.getByText(name, { exact: true })
  const toggle = page.locator('button[aria-label$=" 展开或收起"][aria-expanded]')
  const child = page.locator('button[aria-label$="验收会话展开或收起"]')
  const expanded = async () => (await toggle.getAttribute('aria-expanded')) === 'true'
  const change = async (open) => {
    if ((await expanded()) !== open) {
      await toggle.click()
    }
    await until(async () => (await expanded()) === open && (await child.isVisible()) === open)
  }
  const unique = async (state) => {
    for (const name of ['帮助', '设置']) {
      const entry = button(name)
      const count = await entry.count()
      ctx.check(
        `${state} · ${name}入口唯一且可用`,
        count === 1 && (await entry.isVisible()) && (await entry.isEnabled()),
        count
      )
    }
  }
  const initial = await expanded()
  let overlay
  try {
    ctx.step('展开版本工作区，收起后再次核对全局入口')
    await change(false)
    await change(true)
    await unique('展开')
    await ctx.shot('展开工作区', toggle)
    await change(false)
    await unique('收起')
    await ctx.shot('收起工作区', toggle)
    ctx.step('从帮助打开反馈表单，不发送')
    await page.waitForTimeout(500)
    await button('帮助').click()
    overlay = text('发送反馈')
    await overlay.click()
    const dialog = page.getByRole('dialog').filter({ hasText: '发送反馈' })
    overlay = dialog
    await dialog.locator('textarea').waitFor({ state: 'visible' })
    ctx.check(
      '反馈表单可填写并提供发送入口',
      (await dialog.locator('textarea').isEditable()) &&
        (await dialog.getByRole('button', { name: '发送', exact: true }).isVisible())
    )
    await ctx.shot('反馈标题', dialog.getByText('发送反馈', { exact: true }))
    await dialog.getByRole('button', { name: '取消', exact: true }).click()
    await dialog.waitFor({ state: 'hidden' })
    ctx.step('从设置进入分享链接管理页，仅核对页面入口')
    await button('设置').click()
    overlay = text('分享链接').first()
    await overlay.click()
    const title = text('你已发布的链接')
    await title.waitFor({ state: 'visible' })
    ctx.check(
      '已发布链接管理页展示 Bots 和技能分区',
      (await page
        .locator('section h3')
        .filter({ hasText: /^Bots$/ })
        .isVisible()) &&
        (await page
          .locator('section h3')
          .filter({ hasText: /^技能$/ })
          .isVisible())
    )
    await ctx.shot('已发布链接管理页标题', title)
  } finally {
    if (await overlay?.isVisible()) {
      await page.keyboard.press('Escape')
      await overlay.waitFor({ state: 'hidden' })
    }
    await change(initial)
  }
}
