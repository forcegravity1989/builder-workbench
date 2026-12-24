import { execFileSync } from 'node:child_process'
import type { Page } from '@playwright/test'
import { expect } from '../../e2e/app-fixtures/workbench-app'
import { ensureTerminalVisible } from '../../e2e/desktop/renderer-probes/store'
import { prepareWorktree } from './card'

export async function prepareSleep(page: Page, repo: string) {
  const { card, id, dir, before, read } = await prepareWorktree(page, repo, '校对文稿')
  const dim = card.locator('[data-worktree-sleeping-dim]')
  const actions = card.locator('[data-worktree-card-quick-actions]')
  const button = actions.getByRole('button', { name: /^(休眠|Sleep)$/i })
  const sessions = () => page.evaluate(() => window.api.pty.listSessions({ connectionId: null }))
  let ids: string[] = []
  return {
    card,
    async ready() {
      await card.click()
      await expect
        .poll(() => page.evaluate(() => window.__store!.getState().activeWorktreeId))
        .toBe(id)
      await ensureTerminalVisible(page)
      // Match the renderer's terminal IDs against live local sessions before relying on their absence.
      await expect
        .poll(
          async () => {
            ids = await page.evaluate((id) => {
              const state = window.__store!.getState()
              return (state.tabsByWorktree[id] ?? []).flatMap(
                (tab) => state.ptyIdsByTabId[tab.id] ?? []
              )
            }, id)
            const live = await sessions()
            return (
              ids.length > 0 && ids.every((key) => live.some((s) => s.id === key && !s.exiting))
            )
          },
          { timeout: 20000, message: '确认目标工作树绑定的终端在本机运行' }
        )
        .toBe(true)
      await expect(dim).toHaveCount(0)
      await card.locator('[data-worktree-card-hover-trigger]').hover()
      await expect(actions).toHaveCSS('opacity', '1')
      await expect(button).toBeVisible()
      return `「校对文稿」有 ${ids.length} 个本机终端会话，休眠按钮可见。分支 ${before.branch}，提交 ${before.head.slice(0, 10)}。`
    },
    async sleep() {
      expect(ids.length).toBeGreaterThan(0)
      await button.click()
      await expect(dim).toBeVisible()
      await expect
        .poll(
          async () =>
            (await sessions()).filter((s) => ids.includes(s.id) || s.worktreeId === id).length,
          { timeout: 20000, message: '本机终端清单中应不再有目标会话' }
        )
        .toBe(0)
      const trees = execFileSync('git', ['-C', repo, 'worktree', 'list', '--porcelain'], {
        encoding: 'utf8',
        windowsHide: true
      })
      expect(trees.split(/\r?\n/)).toContain(`worktree ${dir}`)
      const after = read()
      expect(after, '休眠后分支和提交不变').toEqual(before)
      await expect(dim).toBeVisible()
      return `「校对文稿」已休眠，原有 ${ids.length} 个终端会话均已释放。Git 仍列出该工作树，分支 ${after.branch}，提交 ${after.head.slice(0, 10)}。`
    }
  }
}
