import { execFileSync } from 'node:child_process'
import type { Page } from '@playwright/test'
import { expect } from '../../e2e/app-fixtures/workbench-app'
import { ensureTerminalVisible } from '../../e2e/desktop/renderer-probes/store'
import { hoverActions, prepareWorktree } from './card'

export async function prepareSleep(page: Page, repo: string) {
  const { card, id, dir, before, read } = await prepareWorktree(page, repo, '校对文稿')
  const dim = card.locator('[data-worktree-sleeping-dim]')
  const actions = card.locator('[data-worktree-card-quick-actions]')
  const button = actions.getByRole('button', { name: /^(休眠|Sleep)$/i })
  const mainId = await page.evaluate(
    (path) =>
      Object.values(window.__store!.getState().worktreesByRepo)
        .flat()
        .find((w) => w.isMainWorktree && w.path.replaceAll('\\', '/') === path)?.id,
    repo.replaceAll('\\', '/')
  )
  if (!mainId || mainId === id) {
    throw new Error('未找到临时仓库的主工作树')
  }
  const main = page.locator(`[data-worktree-sidebar] [role=option][data-worktree-id="${mainId}"]`)
  const sessions = () => page.evaluate(() => window.api.pty.listSessions({ connectionId: null }))
  const bound = (key: string) =>
    page.evaluate((key) => {
      const state = window.__store!.getState()
      return (state.tabsByWorktree[key] ?? []).flatMap((tab) => state.ptyIdsByTabId[tab.id] ?? [])
    }, key)
  async function running(key: string, original?: string[]) {
    const bindings = await bound(key)
    const live = await sessions()
    const keys = original ?? bindings
    return keys.length > 0 &&
      keys.every((k) => bindings.includes(k) && live.some((s) => s.id === k && !s.exiting))
      ? keys
      : []
  }
  async function activate(row: typeof card, key: string) {
    await row.click()
    await expect
      .poll(() => page.evaluate(() => window.__store!.getState().activeWorktreeId))
      .toBe(key)
    await ensureTerminalVisible(page)
    let keys: string[] = []
    await expect
      .poll(
        async () => {
          keys = await running(key)
          return keys.length
        },
        { timeout: 20000, message: '工作树应绑定正在运行的本机终端' }
      )
      .toBeGreaterThan(0)
    return keys
  }
  let ids: string[] = []
  let retained: string[] = []
  return {
    card,
    main,
    async baseline() {
      retained = await activate(main, mainId)
      return `主工作树已绑定 ${retained.length} 个运行中的本机终端，记录原会话供休眠后比对。`
    },
    async ready() {
      ids = await activate(card, id)
      expect(ids.some((k) => retained.includes(k))).toBe(false)
      expect(await running(mainId, retained), '两棵树的终端应同时运行').toEqual(retained)
      await expect(dim).toHaveCount(0)
      await hoverActions(card, button)
      await expect(actions).toHaveCSS('opacity', '1')
      await expect(button).toBeVisible()
      return `「校对文稿」有 ${ids.length} 个本机终端会话，休眠按钮可见。分支 ${before.branch}，提交 ${before.head.slice(0, 10)}。`
    },
    async sleep() {
      expect(ids.length).toBeGreaterThan(0)
      expect(retained.length).toBeGreaterThan(0)
      await hoverActions(card, button)
      await button.click()
      await expect(dim).toBeVisible()
      await expect
        .poll(
          async () =>
            (await sessions()).filter((s) => ids.includes(s.id) || s.worktreeId === id).length,
          { timeout: 20000, message: '本机终端清单中应不再有目标会话' }
        )
        .toBe(0)
      expect(await running(mainId, retained), '主工作树应保留原终端会话').toEqual(retained)
      const trees = execFileSync('git', ['-C', repo, 'worktree', 'list', '--porcelain'], {
        encoding: 'utf8',
        windowsHide: true
      })
      expect(trees.split(/\r?\n/)).toContain(`worktree ${dir}`)
      const after = read()
      expect(after, '休眠后分支和提交不变').toEqual(before)
      await expect(dim).toBeVisible()
      return `「校对文稿」已休眠，原有 ${ids.length} 个终端会话均已释放。主工作树原有 ${retained.length} 个会话仍绑定且运行中。Git 仍列出该工作树，分支 ${after.branch}，提交 ${after.head.slice(0, 10)}。`
    }
  }
}
