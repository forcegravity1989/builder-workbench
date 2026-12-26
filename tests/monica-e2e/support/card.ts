import { execFileSync } from 'node:child_process'
import type { Locator, Page } from '@playwright/test'
import { dismissSetupScriptPrompts } from '../../e2e/workspaces/sidebar/sidebar-setup-prompt'
import { expect } from '../../e2e/app-fixtures/workbench-app'

function git(dir: string, ...args: string[]) {
  return execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', windowsHide: true }).trim()
}

export async function prepareWorktree(page: Page, repo: string, title: string) {
  // A first-run tour can move focus and the card intro can intercept the first hover.
  await page.evaluate(() => {
    const state = window.__store!.getState()
    state.markWorktreeCardsIntroNoticeSeen()
    state.markWorktreeCardsV2IntroNoticeSeen()
    state.markContextualToursSeen(['workbench-versions'])
    state.dismissContextualTour('workbench-versions')
  })
  await dismissSetupScriptPrompts(page)
  const tree = git(repo, 'worktree', 'list', '--porcelain')
    .split(/\r?\n\r?\n/)
    .find((block) => block.includes('branch refs/heads/workbench-e2e-secondary'))
  if (!tree) {
    throw new Error('临时仓库没有创建第二棵工作树')
  }
  const dir = tree.split(/\r?\n/)[0].slice('worktree '.length)
  const read = () => ({
    branch: git(dir, 'branch', '--show-current'),
    head: git(dir, 'rev-parse', 'HEAD')
  })
  const before = read()
  expect(before.branch).toBe('workbench-e2e-secondary')
  // Give the workspace a distinct title so duplicate branch labels cannot masquerade as titles.
  const id = await page.evaluate(
    async ({ dir, title }) => {
      const s = window.__store!.getState()
      const w = Object.values(s.worktreesByRepo)
        .flat()
        .find((w) => !w.isMainWorktree && w.path.replaceAll('\\', '/') === dir)
      if (!w) {
        throw new Error('侧栏未加载 Git 记录的普通工作树')
      }
      await s.updateWorktreeMeta(
        w.id,
        { displayName: title },
        { executionHostId: w.hostId ?? 'local' }
      )
      return w.id
    },
    { dir, title }
  )
  const card = page.locator(`[data-worktree-sidebar] [role=option][data-worktree-id="${id}"]`)
  await expect(card.locator('[data-worktree-card-v2]')).toBeVisible()
  await expect(card).toContainText(title)
  return { card, id, read, before, dir }
}

export async function prepareCard(page: Page, repo: string) {
  const title = '审阅草稿'
  const { id } = await prepareWorktree(page, repo, title)
  const paths = git(repo, 'worktree', 'list', '--porcelain')
    .split(/\r?\n/)
    .filter((line) => line.startsWith('worktree '))
    .map((line) => line.slice(9))
  expect(paths).toHaveLength(2)
  const ids = await page.evaluate((paths) => {
    const trees = Object.values(window.__store!.getState().worktreesByRepo).flat()
    return paths.map((path) => trees.find((tree) => tree.path.replaceAll('\\', '/') === path)?.id)
  }, paths)
  // Git lists the main worktree first, regardless of sidebar sorting.
  expect(ids[1]).toBe(id)
  expect(ids[0]).not.toBe(id)
  const sidebar = page.locator('[data-worktree-sidebar]')
  const rowFor = (key: string | undefined) => {
    expect(key).toBeTruthy()
    return sidebar.locator(`[role=option][data-worktree-id="${key}"]`)
  }
  return {
    sidebar,
    main: rowFor(ids[0]),
    card: rowFor(id),
    async verify() {
      const rows = sidebar.locator('[role=option][data-worktree-id]')
      await expect(rows).toHaveCount(paths.length)
      const labels: string[] = []
      for (const key of ids) {
        const row = rowFor(key)
        await expect(row).toHaveCount(1)
        await expect(row).toBeInViewport()
        const heading = row.locator('[data-worktree-title-inline-rename]')
        await expect(heading).toBeVisible()
        const label = (await heading.innerText()).trim()
        expect(label).toBeTruthy()
        if (key === id) {
          expect(label).toBe(title)
        }
        expect((await row.innerText()).split(label).length - 1, '卡片标题出现次数').toBe(1)
        labels.push(label)
      }
      return `Git 列出 ${paths.length} 棵工作树。侧栏「${labels.join('」「')}」各有一张卡片，每张卡片的标题只出现一次。`
    }
  }
}

// A version row can finish loading above this tree after the pointer lands.
// Reacquire only the hover target. Never repeat a click that changes the tree.
export async function hoverActions(card: Locator, ...buttons: Locator[]) {
  const actions = card.locator('[data-worktree-card-quick-actions]')
  await expect(async () => {
    await card.locator('[data-worktree-card-hover-trigger]').hover({ modifiers: [], timeout: 1500 })
    await expect(actions).toHaveCSS('opacity', '1', { timeout: 1500 })
    await expect(actions).toHaveCSS('pointer-events', 'auto', { timeout: 1500 })
    // All targets must be reachable in the same hover, even if the list reflows between probes.
    for (const button of buttons) {
      await button.click({ trial: true, timeout: 1500 })
    }
  }).toPass({ timeout: 10000 })
}

export async function checkDeleteAction(row: Locator, allowed: boolean) {
  const actions = row.locator('[data-worktree-card-quick-actions]')
  const sleep = actions.getByRole('button', { name: /^(休眠|Sleep)$/i })
  const scope = allowed ? actions : row
  const button = scope.getByRole('button', { name: /^(删除工作区|Delete workspace)$/i })
  await hoverActions(row, ...(allowed ? [sleep, button] : [sleep]))
  await expect(sleep).toBeVisible()
  if (allowed) {
    await expect(button).toBeVisible()
    await expect(button).toHaveCSS('opacity', '1')
  } else {
    await expect(button).toHaveCount(0)
  }
  const title = await row.locator('[data-worktree-title-inline-rename]').innerText()
  const labels = await actions
    .getByRole('button')
    .evaluateAll((buttons) => buttons.map((button) => button.getAttribute('aria-label')))
  return `「${title}」显示的快捷操作为${labels.join('、')}。删除按钮数量为 ${await button.count()}。`
}
