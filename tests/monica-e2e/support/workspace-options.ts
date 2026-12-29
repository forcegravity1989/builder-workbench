import type { Page } from '@playwright/test'
import { expect } from '../../e2e/app-fixtures/workbench-app'
import { prepareCard } from './card'

export async function workspaceOptions(page: Page, repo: string) {
  const trees = await prepareCard(page, repo)
  await trees.verify()
  const sidebar = page.locator('[data-sidebar-content-shell]:visible').filter({
    has: page.locator('[data-sidebar-header-actions]')
  })
  const name = /^(Workspace options|工作区选项)/i
  const options = page.getByRole('button', { name })
  const trigger = sidebar.locator('[data-sidebar-header-actions]').getByRole('button', { name })
  const rows = sidebar.locator('[role=option][data-worktree-id]')
  const list = sidebar.locator('[data-worktree-sidebar-container]')
  const empty = list.getByText(/^(No workspaces found|未找到工作区)$/i)
  const clear = list.getByRole('button', { name: /^(Clear filters|清除筛选条件)$/i })
  const sortLabel = /^(Sort by|排序方式)$/i
  const menu = page.getByRole('menu').filter({ hasText: /Group by|分组依据/i })
  const toggle = menu.locator('[data-slot="toggle-group-item"]')
  const none = toggle.filter({ hasText: /^(None|无)$/i })
  const project = toggle.filter({ hasText: /^(Project|项目)$/i })

  await page.evaluate(() => {
    const state = window.__store!.getState()
    state.setWorktreeCardsIntroKeptHintOpen(false)
    state.setGroupBy('repo')
    // Match the sync evaluation fixture. The catalog prunes unknown project IDs on refresh.
    window.__store!.setState({
      sshTargetLabels: new Map([...state.sshTargetLabels, ['synthetic-empty', 'Empty test host']])
    })
    state.setVisibleWorkspaceHostIds(['ssh:synthetic-empty'])
  })

  async function checkHeader() {
    const size = await page.evaluate(() => ({ width: window.innerWidth }))
    await page.mouse.move(size.width - 4, 4)
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur()
      }
    })
    await expect(options).toHaveCount(1)
    expect(await sidebar.evaluate((shell) => shell.matches(':hover, :focus-within'))).toBe(false)
    await expect(trigger).toBeVisible()
    await expect(trigger).toBeInViewport()
    await expect(trigger).toHaveAttribute('aria-expanded', 'false')
    await expect(menu).toBeHidden()
    expect(
      await page.evaluate(() => window.__store!.getState().worktreeCardsIntroKeptHintOpen)
    ).toBe(false)
    // Opacity on a parent can conceal a button that still has a Playwright-visible box.
    const visible = () =>
      trigger.evaluate((button) => {
        const header = button.closest('[data-sidebar-header-actions]')
        if (!header || header.matches(':hover, :focus-within')) {
          return false
        }
        for (let node: Element | null = button; node; node = node.parentElement) {
          if (getComputedStyle(node).opacity !== '1') {
            return false
          }
        }
        return true
      })
    await expect.poll(visible).toBe(true)
    return await trigger.getAttribute('aria-label')
  }

  return {
    sidebar,
    menu,
    trigger,
    rows,
    clear,
    trees,
    async empty() {
      await expect(empty).toBeVisible()
      await expect(clear).toBeVisible()
      await expect(rows).toHaveCount(0)
      const label = await checkHeader()
      expect(await page.evaluate(() => window.__store!.getState().visibleWorkspaceHostIds)).toEqual(
        ['ssh:synthetic-empty']
      )
      return `列表显示「${await empty.innerText()}」，共 ${await rows.count()} 行。鼠标和焦点离开后，顶栏「${label}」及其父层均完全可见。`
    },
    async open() {
      await trigger.click()
      await expect(menu).toBeVisible()
      await expect(project).toHaveAttribute('data-state', 'on')
      await expect(menu.getByText(sortLabel)).toBeVisible()
      await expect(menu.getByText(/^(Filters|筛选条件)$/i)).toBeVisible()
      return `当前分组为「${await project.innerText()}」，菜单包含「${await menu.getByText(sortLabel).innerText()}」和筛选条件。`
    },
    async ungroup() {
      await none.click()
      await expect(none).toHaveAttribute('data-state', 'on')
      await expect(project).toHaveAttribute('data-state', 'off')
      await expect(empty).toBeVisible()
      await expect(rows).toHaveCount(0)
      return `已选择「${await none.innerText()}」，列表显示「${await empty.innerText()}」。`
    },
    async restore() {
      await page.keyboard.press('Escape')
      await expect(menu).toBeHidden()
      await clear.click()
      await expect(empty).toBeHidden()
      const labels = await trees.verify()
      const label = await checkHeader()
      await trigger.click()
      await expect(none).toHaveAttribute('data-state', 'on')
      const state = await page.evaluate(() => {
        const { groupBy, filterRepoIds, visibleWorkspaceHostIds } = window.__store!.getState()
        return { groupBy, filterRepoIds, visibleWorkspaceHostIds }
      })
      expect(state).toEqual({ groupBy: 'none', filterRepoIds: [], visibleWorkspaceHostIds: null })
      const selected = await none.innerText()
      await page.keyboard.press('Escape')
      await expect(menu).toBeHidden()
      return `${labels}顶栏只有一个「${label}」，重开菜单分组仍为「${selected}」。`
    }
  }
}
