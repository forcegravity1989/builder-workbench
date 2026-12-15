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
  await page.evaluate(
    (name) => window.__store.getState().openSettingsTarget({ pane: name, repoId: null }),
    pane
  )
}
export async function clicks(page, selectors = []) {
  for (const selector of selectors) {
    await page.locator(selector).click()
  }
}
