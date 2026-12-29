import { Blocked, requireFixture } from './support.mjs'

export async function versionIdentity(ctx) {
  const { page } = ctx
  ctx.issue(
    '安装包中的主窗口菜单、原生关于面板与插件宿主兼容',
    new Blocked('需对应的安装包、可独立读回的原生窗口和跨版本插件夹具')
  )
  const versions = await page.evaluate(() => window.api.updater.getVersionInfo())
  requireFixture(
    versions?.productVersion && versions?.upstreamVersion,
    '无法读取运行时产品版和上游基线'
  )
  ctx.check(
    '运行时分别报告 Monica 产品版和 Orca 基线',
    versions.product === 'monica' && versions.productVersion !== versions.upstreamVersion,
    versions
  )

  const help = page.getByRole('button', { name: /^(帮助|Help)$/ })
  await help.click()
  try {
    const menu = page.getByRole('menu')
    const about = menu.getByRole('menuitem', { name: /关于|About/i })
    const check = menu.getByRole('menuitem', { name: /检查更新|Check for Updates/i })
    const text = await about.textContent()
    ctx.check(
      '帮助菜单提供 Monica 关于入口和检查更新入口',
      /Monica/i.test(text ?? '') && (await check.isVisible()),
      text
    )
    await ctx.shot('帮助菜单版本入口', menu)
  } finally {
    await page.keyboard.press('Escape')
  }

  ctx.step('打开设置的通用更新区域')
  await page.evaluate(() => {
    const state = window.__store.getState()
    state.openSettingsTarget({ pane: 'general', repoId: null })
    state.openSettingsPage()
  })
  try {
    const title = page.getByText(/^Monica (更新|Updates)$/i, { exact: true })
    const [baseVersion] = versions.productVersion.split('-')
    const version = page.getByText(`Monica ${baseVersion}`, { exact: true })
    await title.waitFor()
    await version.waitFor()
    const text = await version.evaluate((element) => element.parentElement?.textContent)
    ctx.check('Monica 更新区域显示运行时产品版', text === `Monica ${versions.productVersion}`, {
      productVersion: versions.productVersion,
      text
    })
    const card = page.locator('[class~="@container/about-status"]').filter({ has: version })
    const upstream = card.getByText(`Orca ${versions.upstreamVersion}`, { exact: true })
    ctx.check('同一更新卡单独显示运行时 Orca 基线', await upstream.isVisible(), {
      expected: versions.upstreamVersion,
      displayed: await card.allInnerTexts()
    })
    await ctx.shot('Monica 更新区域中的运行版本')
  } finally {
    await page.evaluate(() => {
      const state = window.__store.getState()
      state.closeSettingsPage()
      state.clearSettingsTarget()
    })
  }
}
