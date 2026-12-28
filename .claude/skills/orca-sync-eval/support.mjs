import { setTimeout as wait } from 'node:timers/promises'

export class Blocked extends Error {}
export function requireFixture(ok, message) {
  if (!ok) {
    throw new Blocked(message)
  }
}
export async function until(read, timeout = 10000, interval = 100) {
  const end = Date.now() + timeout
  do {
    const value = await read()
    if (value) {
      return value
    }
    await wait(interval)
  } while (Date.now() < end)
  throw new Blocked('等待可观察结果超时')
}
export async function openSettings(page, pane) {
  await page.evaluate((name) => {
    const state = window.__store.getState()
    state.openSettingsTarget({ pane: name, repoId: null })
    state.openSettingsPage()
  }, pane)
  await page.waitForFunction(() => {
    const state = window.__store.getState()
    return state.activeView === 'settings' && !state.settingsNavigationTarget
  })
  const panel =
    pane === 'browser'
      ? page
          .getByRole('switch', {
            name: /在新标签页打开链接与预览|Open links and previews in a side tab/i
          })
          .or(
            page.getByRole('radiogroup', {
              name: /^(链接与预览展示方式|Links & previews layout)$/i
            })
          )
      : page.getByRole('button', { name: /^(共享|Share|管理|Manage)$/ }).first()
  await panel.waitFor({ state: 'visible' })
  return panel
}
export async function clicks(page, selectors = []) {
  for (const selector of selectors) {
    await page.locator(selector).click()
  }
}

// Keep Playwright call logs and clipboard contents out of shared results.
export function diagnostic(error) {
  if (error instanceof Blocked) {
    return error.message
  }
  const where =
    error?.stack?.match(
      /(?:appearance-theme|feedback|help-group-shell|browser|sharing|clone|navigation|annotate|cycle-cases|cycle-fixture|support|run)\.mjs:\d+:\d+/
    )?.[0] || '执行环境'
  const kind = /closed|disconnected|Target page/i.test(error?.message)
    ? '页面或进程已退出'
    : error?.name === 'TimeoutError'
      ? '等待超时'
      : '执行异常'
  return `${kind} · ${where}`
}
