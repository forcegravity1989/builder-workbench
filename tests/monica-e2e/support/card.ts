import { execFileSync } from 'node:child_process'
import type { Page } from '@playwright/test'
import { expect } from '../../e2e/app-fixtures/workbench-app'

function git(dir: string, ...args: string[]) {
  return execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', windowsHide: true }).trim()
}

export async function prepareWorktree(page: Page, repo: string, title: string) {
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
  const { card, read, before } = await prepareWorktree(page, repo, title)
  await page.getByRole('button', { name: /^(Workspace options|工作区选项)$/i }).click()
  const tile = page.locator('[data-card-display-tile=identity]')
  await expect(tile).toHaveText(/分支|Branch/i)
  return {
    card,
    async display(show: boolean) {
      await tile.click()
      await expect(tile).toHaveAttribute('aria-pressed', String(show))
      await expect(card).toBeInViewport()
      await expect(card.locator('[data-worktree-title-inline-rename]')).toHaveText(title)
      await expect
        .poll(async () => (await card.innerText()).split(before.branch).length - 1, {
          message: '分支名出现次数'
        })
        .toBe(Number(show))
      await expect(card.locator('[data-worktree-title-inline-rename]')).toBeVisible()
      if (show) {
        await expect(card.getByText(before.branch, { exact: true })).toBeVisible()
      }
      const text = await card.innerText()
      expect(text.split(title).length - 1, '卡片标题出现次数').toBe(1)
      const after = read()
      expect(after, 'Git 分支与提交应保持不变').toEqual(before)
      return `「${title}」出现 1 次，${show ? `显示 ${after.branch}` : '分支名已隐藏'}。Git 仍在 ${after.branch}，提交 ${after.head.slice(0, 10)}。`
    },
    async start() {
      await expect(tile).toHaveAttribute('aria-pressed', 'false')
    }
  }
}
