import type { Locator, Page } from '@playwright/test'
import { expect } from '../../e2e/app-fixtures/workbench-app'

export const worktreeComposer = (page: Page) =>
  page.getByRole('dialog', { name: /^(创建工作树|Create worktree)$/i })

export async function blankTerminal(page: Page, dialog: Locator) {
  const picker = dialog.locator('[data-agent-launch-picker-trigger]')
  const blank = /空白终端|Blank Terminal/i
  await expect(picker).toBeEnabled()
  if (!blank.test(await picker.innerText())) {
    await picker.click()
    await page
      .getByRole('menuitem', { name: blank })
      .or(page.getByRole('tab', { name: blank }))
      .click()
  }
  await expect(picker).toContainText(blank)
}

export async function renameIssue(dialog: Locator, name: string) {
  const advanced = dialog.getByRole('button', { name: /^(高级|Advanced)$/i })
  if ((await advanced.getAttribute('aria-expanded')) !== 'true') {
    await advanced.click()
  }
  const field = dialog.getByPlaceholder(/^(工作区名称|Workspace name)$/i)
  await field.clear()
  await expect(field).toHaveValue('')
  await field.fill(name)
  await expect(field).toHaveValue(name)
  await expect(dialog.locator('[data-workspace-source-pill]')).toBeVisible()
}
