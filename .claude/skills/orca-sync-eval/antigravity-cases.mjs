import { Blocked, requireFixture, until } from './support.mjs'

const options = { timeout: 7000 }
const names = {
  optimizer: /^(请求优化|Request optimization)$/,
  threshold: /^(自动压缩阈值|Auto-compact threshold)$/
}

async function openOptimizer(page) {
  await page.evaluate(() => {
    const state = window.__store.getState()
    state.openSettingsTarget({ pane: 'agents', repoId: null })
    state.openSettingsPage()
  })
  await page.waitForFunction(
    () => {
      const state = window.__store.getState()
      return state.activeView === 'settings' && !state.settingsNavigationTarget
    },
    null,
    options
  )
  const agent = page.getByText('Antigravity', { exact: true }).filter({ visible: true }).first()
  if (!(await agent.isVisible())) {
    await page
      .getByText(/^(可安装|Available to install)$/)
      .filter({ visible: true })
      .first()
      .click(options)
  }
  await agent.click(options)
  const toggle = page.getByRole('switch', { name: names.optimizer })
  await toggle.waitFor({ state: 'visible', ...options })
  return toggle
}

function verify(ctx, label, ok, value) {
  ctx.check(label, ok, value)
  if (!ok) {
    throw new Blocked(label)
  }
}

const readOptimizer = (page) =>
  page.evaluate(async () => {
    const { enabled, autoCompactTokens } = await window.api.antigravityRequestOptimizer.read()
    return { enabled, autoCompactTokens }
  })

async function verifyThreshold(ctx, tokens) {
  let state
  const matched = await until(async () => {
    state = await readOptimizer(ctx.page)
    return state.enabled && state.autoCompactTokens === tokens
  }, options.timeout).catch((error) => {
    if (!(error instanceof Blocked)) {
      throw error
    }
    return false
  })
  verify(ctx, `阈值读回为 ${tokens}`, matched, state)
}

function requireIsolated(ctx) {
  requireFixture(ctx.config.isolated === true, '请使用全新的本机隔离配置')
}

async function masterToggle(ctx) {
  requireIsolated(ctx)
  const { page } = ctx
  ctx.step('查看 Antigravity 请求优化默认值')
  const toggle = await openOptimizer(page)
  const threshold = page.getByRole('radiogroup', { name: names.threshold })
  const original = await readOptimizer(page)
  verify(
    ctx,
    '隔离配置默认开启',
    original.enabled === true && (await toggle.getAttribute('aria-checked')) === 'true',
    original
  )
  await ctx.shot('请求优化默认开启', toggle)
  for (const enabled of [false, true]) {
    ctx.step(enabled ? '重新开启请求优化' : '关闭请求优化')
    await toggle.click(options)
    await page
      .locator(`[role="switch"][aria-controls]:not([disabled])[aria-checked="${enabled}"]`)
      .and(toggle)
      .waitFor({ state: 'visible', ...options })
    await threshold.waitFor({ state: enabled ? 'visible' : 'hidden', ...options })
    await page.keyboard.press('Escape')
    await page.waitForFunction(
      () => window.__store.getState().activeView !== 'settings',
      null,
      options
    )
    await openOptimizer(page)
    const readback = await readOptimizer(page)
    verify(
      ctx,
      '重开设置后的开关状态',
      readback.enabled === enabled &&
        (await toggle.getAttribute('aria-checked')) === String(enabled),
      readback
    )
    await ctx.shot(enabled ? '重开设置后仍开启' : '重开设置后仍关闭', toggle)
  }
  throw new Blocked('待验证新会话生效、显式环境变量优先及远端和网页设置')
}

async function thresholds(ctx) {
  requireIsolated(ctx)
  const { page } = ctx
  await openOptimizer(page)
  ctx.step('选择预设和自定义自动压缩阈值')
  for (const preset of [220, 450]) {
    await page.getByRole('radio', { name: `${preset}K`, exact: true }).click(options)
    await verifyThreshold(ctx, preset * 1000)
  }
  await page.getByRole('radio', { name: /^(自定义|Custom)$/ }).click(options)
  const input = page.getByRole('spinbutton', {
    name: /^(自定义自动压缩阈值|Custom auto-compact threshold)$/
  })
  const form = input.locator('xpath=ancestor::form')
  const save = form.getByRole('button', { name: /^(保存|Save)$/ })
  for (const value of ['49', '2001']) {
    await input.fill(value, options)
    const invalid = await input.evaluate((el) => !el.validity.valid)
    verify(
      ctx,
      `拒绝越界值 ${value}K`,
      invalid && (await input.inputValue()) === value && !(await save.isVisible())
    )
    await input.press('Enter', options)
    await verifyThreshold(ctx, 450000)
    await ctx.shot(`越界阈值 ${value}K`, form)
  }
  await input.fill('360', options)
  await save.click(options)
  await verifyThreshold(ctx, 360000)
  await ctx.shot('自定义阈值 360K', form)
  throw new Blocked('待验证真实长会话达到阈值后只压缩一次、完成后续发及失败后的重试行为')
}

async function diagnostics(ctx) {
  requireIsolated(ctx)
  const { page } = ctx
  await openOptimizer(page)
  ctx.step('查看并刷新空白请求诊断')
  await page.getByRole('button', { name: /^(查看诊断|View diagnostics)$/ }).click(options)
  const dialog = page.getByRole('dialog', { name: /^(请求诊断|Request diagnostics)$/ })
  const empty = dialog.getByText(/暂无 Antigravity 中继|No Antigravity relay/i)
  await empty.waitFor({ state: 'visible', ...options })
  verify(ctx, '无会话时诊断显示空状态', await empty.isVisible())
  await ctx.shot('请求诊断空状态', dialog)
  await dialog.getByRole('button', { name: /^(刷新|Refresh)$/ }).click(options)
  await empty.waitFor({ state: 'visible', ...options })
  verify(ctx, '执行刷新后诊断面板仍显示空状态', await empty.isVisible())
  throw new Blocked('待验证真实中继与自动压缩记录、清空后重开和敏感内容排除')
}

export const antigravityCases = {
  M181: masterToggle,
  M183: thresholds,
  M185: diagnostics
}
