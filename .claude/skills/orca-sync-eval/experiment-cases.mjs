import { createFixture } from './fixture.mjs'
import { requireFixture } from './support.mjs'

const dashboardToggle = [
  'experimentalAgentDashboardPopout',
  /^(切换代理仪表盘|Toggle Agent Dashboard)$/i
]
const railToggle = ['experimentalAppRail', /^(切换应用栏|Toggle App Rail)$/i]
const activityToggle = ['experimentalActivityCenter', /^(切换活动中心|Toggle Activity Center)$/i]
const workspaceRows = '[role="option"][data-worktree-id]:visible'

async function openExperiments(page, revealDashboard = false) {
  await page.evaluate(() => {
    const state = window.__store.getState()
    state.openSettingsTarget({ pane: 'experimental', repoId: null })
    state.openSettingsPage()
  })
  const section = page.locator('[data-settings-section="experimental"]')
  await section.waitFor({ state: 'visible' })
  if (
    revealDashboard &&
    !(await section.getByRole('switch', { name: dashboardToggle[1] }).isVisible())
  ) {
    await section.getByRole('heading', { name: /^(实验性|Experimental)$/i }).click({
      modifiers: ['Alt']
    })
  }
}

async function closeSettings(page) {
  await page.keyboard.press('Escape')
  await page.locator('[data-settings-section="experimental"]').waitFor({ state: 'hidden' })
}

async function setExperiment(ctx, [key, name], enabled) {
  const { page } = ctx
  const toggle = page.getByRole('switch', { name })
  await toggle.waitFor({ state: 'visible' })
  if ((await toggle.getAttribute('aria-checked')) !== String(enabled)) {
    await toggle.click()
  }
  await page.waitForFunction(
    ({ key, enabled }) => window.__store.getState().settings?.[key] === enabled,
    { key, enabled }
  )
  const stored = await page.evaluate(async (key) => (await window.api.settings.get())[key], key)
  ctx.check(`${key} 已写回`, stored === enabled, { enabled, stored })
}

async function expectVisibility(ctx, label, locator, visible) {
  try {
    await locator.waitFor({ state: visible ? 'visible' : 'hidden', timeout: 8000 })
    ctx.check(label, true, { visible })
    return true
  } catch (error) {
    if (error.name !== 'TimeoutError') {
      throw error
    }
    ctx.check(label, false, { expected: visible, visible: await locator.isVisible() })
    return false
  }
}

async function showSidebar(page) {
  const hidden = await page.evaluate(() => window.__store.getState().sidebarOpen === false)
  if (hidden) {
    await page.getByRole('button', { name: /^(切换侧边栏|Toggle Sidebar)$/i }).click()
  }
}

async function prepareWorkspaces(ctx, count) {
  const { page, config } = ctx
  requireFixture(config.isolated === true, '实验功能用例需要一次性隔离实例')
  const empty = await page.evaluate(() => window.__store.getState().repos.length === 0)
  requireFixture(empty, '实验功能用例需要空白项目列表')
  for (let index = 0; index < count; index++) {
    const repo = createFixture(config.output)
    const added = await page.evaluate(
      (location) =>
        window.__store.getState().addRepoPath(location, 'git', { runtimeEnvironmentId: null }),
      repo
    )
    requireFixture(added, '合成本地项目登记失败')
  }
  await showSidebar(page)
}

async function workspaceOrder(page, count) {
  await page.waitForFunction(
    ({ selector, count }) => document.querySelectorAll(selector).length >= count,
    { selector: workspaceRows.replace(':visible', ''), count }
  )
  return page
    .locator(workspaceRows)
    .evaluateAll((rows) => rows.map((row) => row.dataset.worktreeId))
}

async function dashboard(ctx) {
  const { page } = ctx
  const entry = page.locator('button[data-contextual-tour-target="agents-sidebar"]')
  ctx.step('在空白工作区通过实验设置开启会话看板')
  await prepareWorkspaces(ctx, 1)
  await workspaceOrder(page, 1)
  await expectVisibility(ctx, '关闭时工作区侧栏没有看板入口', entry, false)
  await openExperiments(page, true)
  await setExperiment(ctx, dashboardToggle, true)
  await closeSettings(page)
  if (await expectVisibility(ctx, '启用后工作区侧栏显示看板入口', entry, true)) {
    await entry.click()
    for (const name of [/^(需要你|Needs You)$/i, /^(工作中|Working)$/i, /^(已完成|Done)$/i]) {
      await expectVisibility(ctx, `看板显示分组 ${name.source}`, page.getByText(name).first(), true)
    }
    await ctx.shot('会话看板的三个会话分组')
    await entry.click()
  }
  await openExperiments(page, true)
  await setExperiment(ctx, dashboardToggle, false)
  await closeSettings(page)
  await expectVisibility(ctx, '再次关闭后工作区侧栏隐藏看板入口', entry, false)
  await ctx.shot('关停后的工作区侧栏')
  requireFixture(false, '会话分组已检查，实际运行中、等待处理和已完成会话待补证')
}

async function activity(ctx) {
  const { page } = ctx
  const entry = page.locator('[aria-label="活动"], [aria-label="Activity"]')
  const close = page.getByRole('button', { name: /^(关闭活动视图|Close Activity View)$/i })
  ctx.step('记录两项工作区顺序，再在实验设置开启应用栏和活动中心')
  await prepareWorkspaces(ctx, 2)
  const before = await workspaceOrder(page, 2)
  requireFixture(
    before.length === 2 && new Set(before).size === 2,
    '需要两个可见且独立的合成工作区'
  )
  const originalRail = await page.evaluate(
    async () => (await window.api.settings.get()).experimentalAppRail === true
  )
  await expectVisibility(ctx, '关闭时左侧没有活动入口', entry, false)
  await openExperiments(page)
  await setExperiment(ctx, railToggle, true)
  await setExperiment(ctx, activityToggle, true)
  await closeSettings(page)
  if (await expectVisibility(ctx, '启用后左侧显示活动入口', entry, true)) {
    await entry.click()
    await expectVisibility(
      ctx,
      '活动收件箱显示空状态',
      page.getByText(/^(已全部处理|All caught up)$/i),
      true
    )
    await ctx.shot('左侧活动入口和空收件箱')
  }
  await openExperiments(page)
  await setExperiment(ctx, activityToggle, false)
  await setExperiment(ctx, railToggle, originalRail)
  await closeSettings(page)
  await expectVisibility(ctx, '再次关闭后左侧活动入口消失', entry, false)
  if (await close.isVisible()) {
    await ctx.shot('关停开关后仍打开的活动视图')
    ctx.event('活动视图在关闭开关后仍需手动关闭')
    await close.click()
  }
  await showSidebar(page)
  const after = await workspaceOrder(page, 2)
  ctx.check('关闭开关后工作区顺序不变', before.join('\n') === after.join('\n'), {
    before,
    after
  })
  await ctx.shot('关停后的侧栏及工作区顺序')
  requireFixture(false, '活动收件箱空状态已检查，实际待处理请求待补证')
}

export const experimentCases = { M150: dashboard, M151: activity }
