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
  expect(ids).toContain(id)
  const sidebar = page.locator('[data-worktree-sidebar]')
  return {
    sidebar,
    async verify() {
      const rows = sidebar.locator('[role=option][data-worktree-id]')
      await expect(rows).toHaveCount(paths.length)
      const labels: string[] = []
      for (const key of ids) {
        expect(key).toBeTruthy()
        const row = sidebar.locator(`[role=option][data-worktree-id="${key}"]`)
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
