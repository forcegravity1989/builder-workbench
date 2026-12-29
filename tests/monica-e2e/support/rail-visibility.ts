import type { Locator, Page } from '@playwright/test'
import { expect } from '../../e2e/app-fixtures/workbench-app'

export async function prepareRailPages(page: Page) {
  await page.evaluate(() =>
    window.__store!.getState().markContextualToursSeen(['workbench-wall', 'workbench-overview'])
  )
}

export async function expectListOnRailPage(list: Locator) {
  // The retained row can have intersection ratio 1 even inside the clipped zero-width column.
  const column = list.locator('xpath=ancestor::*[@data-left-column-list]')
  await expect(column).toHaveCSS('width', '0px')
  await expect(column).toHaveCSS('overflow-x', 'hidden')
  const region = list.locator('xpath=ancestor::*[@data-sidebar-content-shell]')
  await expect(region).toHaveAttribute('aria-hidden', 'true')
  await expect(region).toHaveJSProperty('inert', true)
}
