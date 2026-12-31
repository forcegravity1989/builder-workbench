import type { Page } from '@playwright/test'
import { expect } from '../../e2e/app-fixtures/workbench-app'

// Only dismiss the unrelated status card when it obstructs a real interaction.
export async function handleStatusNotice(page: Page) {
  const usageNotice = page.locator('.status-bar-change-notice-card[role="status"]')
  await page.addLocatorHandler(usageNotice, async (card) => {
    await card.getByRole('button', { name: /^(知道了|Got it)$/ }).click()
    await expect(card).toBeHidden()
  })
}
