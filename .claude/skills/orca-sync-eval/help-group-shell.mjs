import assert, { AssertionError } from 'node:assert/strict'
import path from 'node:path'
import { Blocked, until, requireFixture } from './support.mjs'

export { until }
export const samePath = (a, b) =>
  path.win32.normalize(a).toLowerCase() === path.win32.normalize(b).toLowerCase()

export async function runHelp(ctx, id, checks) {
  const { page, config } = ctx
  const state = await page.evaluate(() => ({
    count: window.__store.getState().repos.length,
    lang: document.documentElement.lang || navigator.language,
    visible: !document.hidden
  }))
  requireFixture(
    state.count === 0 && /^zh/i.test(state.lang) && state.visible,
    '需要中文、空项目列表和可见的专用评测实例。请检查窗口语言和项目数量'
  )
  let step = id
  let assertionFailed = false
  const reportAssertion = (error) => {
    if (!(error instanceof AssertionError)) {
      throw error
    }
    assertionFailed = true
    const location = error.stack?.match(/help-group[\w-]*\.mjs:\d+:\d+/)?.[0]
    ctx.check(step, false, location)
  }
  try {
    const status = await checks({
      page,
      config,
      launch: () => ctx.restart(),
      out: path.resolve(config.output, config.stage, id),
      shot: (locator, label) => ctx.shot(label, locator),
      record: (label, actual) => ctx.event(label, actual),
      reportAssertion,
      setStep: (label) => {
        step = label
        ctx.step(label)
      }
    })
    if (!assertionFailed) {
      ctx.check('已执行实测断言', true)
    }
    if (status !== '通过') {
      ctx.issue('覆盖缺口', new Blocked(status))
    }
  } catch (error) {
    reportAssertion(error)
    await ctx.shot(`${step} · 断言失败`)
  }
}

export async function skipOnboarding(page, confirmRequired = false) {
  const state = await page.evaluate(() => window.api.onboarding.get())
  if (state.closedAt !== null) {
    requireFixture(!confirmRequired, '初次实例没有资格自动显示首次引导')
    return null
  }
  const modal = page.locator('[data-onboarding-modal]')
  await modal.waitFor({ timeout: 20000 })
  const confirm = page.getByRole('dialog', {
    name: /^(退出引导|跳过入门引导|Exit onboarding|Skip onboarding)[？?]$/i
  })
  await page.keyboard.press('Escape')
  const skip = confirm.getByRole('button', { name: /^(退出引导|跳过|Exit onboarding|Skip)$/i })
  await skip.click()
  await modal.waitFor({ state: 'hidden' })
  const closed = await until(async () => {
    const value = await page.evaluate(() => window.api.onboarding.get())
    return value.closedAt ? value : false
  })
  assert.equal(closed.outcome, 'dismissed')
  return closed
}

export async function showWall(page) {
  const wall = page.locator('.wb-wall-page[data-screen=wall]')
  if (!(await wall.isVisible())) {
    await page.getByRole('button', { name: '项目墙', exact: true }).click()
  }
  await wall.waitFor()
  return wall
}

export async function helpItem(page, label) {
  await page.getByRole('button', { name: /^(帮助|Help)$/ }).click()
  const item = page.getByRole('menuitem', { name: label })
  await item.click()
}
