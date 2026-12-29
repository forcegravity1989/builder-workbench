import type { Page } from '@playwright/test'
import { expect } from '../../e2e/app-fixtures/workbench-app'

export async function openSite(page: Page, url: string) {
  await page.waitForFunction(() => Boolean(window.__store?.getState().activeWorktreeId))
  const id = await page.evaluate((target) => {
    const state = window.__store!.getState()
    return state.createBrowserTab(state.activeWorktreeId!, target, { activate: true }).id
  }, url)
  const pane = page.locator(`[data-browser-overlay-tab-id="${id}"]`)
  const summary = pane.getByTestId('browser-certificate-summary')
  const guest = pane.locator('webview:visible')
  return {
    summary,
    blocked: pane.getByRole('heading', { name: /Connection isn't secure|连接不安全/ }),
    guest,
    button: (save: boolean) =>
      save
        ? pane.getByTestId('browser-load-failure-trust-certificate')
        : pane.getByRole('button', { name: /仍然继续|Proceed Anyway/i }),
    async read(n: number) {
      const title = `Local HTTPS request ${n}`
      await expect
        .poll(
          () =>
            guest.evaluate(async (node: Electron.WebviewTag) => {
              try {
                return await node.executeJavaScript('document.querySelector("h1")?.textContent')
              } catch {
                return null
              }
            }),
          { timeout: 15000 }
        )
        .toBe(title)
      await expect(summary).toBeHidden()
      return title
    },
    async close() {
      await page.evaluate((tab) => window.__store!.getState().closeBrowserTab(tab), id)
      await expect(pane).toHaveCount(0)
    }
  }
}
