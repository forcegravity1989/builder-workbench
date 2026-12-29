import { handleStatusNotice } from './status-notice'
import type { Page, Locator } from '@playwright/test'
import { expect } from '../../e2e/app-fixtures/workbench-app'
import { prepareCard } from './card'

export async function hierarchy(page: Page, repo: string) {
  await handleStatusNotice(page)
  const { sidebar, main, card, verify } = await prepareCard(page, repo)
  await verify()
  const projectName = await page.evaluate((repoPath) => {
    const normalize = (value: string) => value.replaceAll('\\', '/').toLowerCase()
    return window
      .__store!.getState()
      .repos.find((candidate) => normalize(candidate.path) === normalize(repoPath))?.displayName
  }, repo)
  if (!projectName) {
    throw new Error('临时项目未登记或缺少名称')
  }
  const header = sidebar.locator('[data-repo-header-id]').filter({
    has: page.getByText(projectName, { exact: true })
  })
  const title = header.getByText(projectName, { exact: true })
  const style = page.getByRole('radiogroup', { name: /^(项目层级样式|Project hierarchy style)$/i })
  const standard = style.getByRole('radio', { name: /^(默认|Default)$/i })
  const emphasized = style.getByRole('radio', { name: /^(强调|Emphasized)$/i })
  const close = page.getByRole('button', { name: /^(关闭设置|Close settings)$/i })

  async function preferences(enabled: boolean) {
    await page.getByRole('button', { name: /^(设置|Settings)$/ }).click()
    await page.getByRole('button', { name: /^(外观|Appearance)$/ }).click()
    await expect(style).toBeVisible()
    await style.scrollIntoViewIfNeeded()
    await expect(enabled ? standard : emphasized).toBeChecked()
    const selection = enabled ? emphasized : standard
    await selection.click()
    await expect(selection).toBeChecked()
    await expect
      .poll(() =>
        page.evaluate(
          async () => (await window.api.settings.get()).workbenchEmphasizeProjectHierarchy
        )
      )
      .toBe(enabled)
    return `已选「${await selection.innerText()}」，保存的项目层级样式为「${enabled ? '强调' : '默认'}」。`
  }

  async function group(project: boolean) {
    await page
      .locator('[data-sidebar-header-actions]:visible')
      .getByRole('button', { name: /^(Workspace options|工作区选项)/i })
      .click()
    const menu = page.getByRole('menu').filter({ hasText: /Group by|分组依据/i })
    const choice = menu.locator('[data-slot="toggle-group-item"]').filter({
      hasText: project ? /^(Project|项目)$/i : /^(None|无)$/i
    })
    await choice.click()
    await expect(choice).toHaveAttribute('data-state', 'on')
    await page.keyboard.press('Escape')
    await expect(menu).toBeHidden()
  }

  async function measure(row: Locator) {
    await expect(row.locator('[data-worktree-card-v2]')).toBeVisible()
    const label = row.locator('[data-worktree-title-inline-rename]')
    await expect(label).toBeVisible()
    return label.evaluate((element) => {
      const surface = element.closest('[data-worktree-card-surface]')!
      return {
        size: getComputedStyle(element).fontSize,
        inset: getComputedStyle(surface).paddingLeft
      }
    })
  }

  const read = async () => ({ main: await measure(main), branch: await measure(card) })
  async function baseline() {
    await expect(title).toHaveCSS('font-size', '13px')
    await expect(header).toBeInViewport()
    const result = await read()
    for (const row of [result.main, result.branch]) {
      expect(row).toEqual({ size: '13px', inset: '10px' })
    }
    return result
  }
  const original = await baseline()
  let ungrouped: typeof original | undefined
  async function inspect(grouped: boolean, enabled: boolean) {
    await expect
      .poll(() => page.evaluate(() => window.__store!.getState().groupBy))
      .toBe(grouped ? 'repo' : 'none')
    await expect
      .poll(() =>
        page.evaluate(
          async () => (await window.api.settings.get()).workbenchEmphasizeProjectHierarchy === true
        )
      )
      .toBe(enabled)
    const active = grouped && enabled
    // V2 applies a 10px floor after subtracting the 4px card inset.
    // Root project rows use 13px + 10px of logical indent, i.e. max(10, 23 - 4).
    const emphasizedRow = { size: '12px', inset: '19px' }
    if (grouped) {
      await expect(title).toHaveCSS('font-size', active ? '14px' : '13px')
      await expect(title).toHaveCSS('font-weight', '600')
      await expect
        .poll(read)
        .toEqual(active ? { main: emphasizedRow, branch: emphasizedRow } : original)
    } else {
      await expect(header).toBeHidden()
      if (!enabled) {
        await expect.poll(read).toMatchObject({ main: { size: '13px' }, branch: { size: '13px' } })
        ungrouped = await read()
      }
      if (!ungrouped) {
        throw new Error('缺少默认样式的无分组基准')
      }
      await expect.poll(read).toEqual(ungrouped)
    }
    const { main: primary, branch } = await read()
    const project = grouped
      ? `项目名 ${await title.evaluate((el) => getComputedStyle(el).fontSize)}，字重 ${await title.evaluate((el) => getComputedStyle(el).fontWeight)}`
      : '未显示项目标题'
    return `${project}，主工作树和普通工作树标题分别为 ${primary.size}、${branch.size}，卡片左内边距分别为 ${primary.inset}、${branch.inset}，仍为同款卡片。`
  }
  return { sidebar, style, preferences, group, inspect, close: () => close.click() }
}
