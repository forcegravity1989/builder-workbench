import { execFileSync } from 'node:child_process'
import path from 'node:path'
import type { Page } from '@playwright/test'
import { expect } from '../../e2e/app-fixtures/workbench-app'
import { projectLinks } from './project-links'
import { handleStatusNotice } from './status-notice'

export async function navigationLayout(page: Page) {
  await handleStatusNotice(page)
  const nav = page.getByRole('navigation', { name: 'Monica 导航' })
  const list = page.locator('[data-worktree-sidebar-container]')
  const wall = nav.getByRole('button', { name: '项目墙', exact: true })
  const workspace = nav.getByRole('button', { name: '版本工作区', exact: true })
  const rail = page.locator('[data-workbench-rail]')
  const footer = page.locator('.workbench-footer-viewport')
  const reveal = page.getByRole('button', { name: /^(显示当前项|Reveal current)$/i })
  const toggle = page.getByRole('button', { name: /^(切换侧边栏|Toggle sidebar)$/i })
  if (!(await list.isVisible())) {
    await workspace.click()
  }
  await expect(list).toBeVisible()

  async function measure(left: boolean) {
    await expect(nav).toHaveCount(1)
    await expect(rail).toHaveCount(left ? 1 : 0)
    await expect(footer).toHaveCount(left ? 0 : 1)
    await expect(wall).toBeInViewport()
    await expect(workspace).toBeInViewport()
    await expect(reveal).toHaveCount(1)
    await expect(reveal).toBeInViewport()
    await expect(reveal).toBeEnabled()
    const panel = left ? rail : footer
    const inbox = page.locator('[data-app-rail-item="activity"]')
    await (left ? expect(inbox).toBeInViewport() : expect(inbox).toHaveCount(0))
    await expect
      .poll(() => page.evaluate(() => window.api.settings.get()))
      .toMatchObject({ experimentalAppRail: left, experimentalActivityCenter: left })
    const bounds = await panel.boundingBox()
    const rows = await list.boundingBox()
    const tool = await reveal.boundingBox()
    if (!bounds || !rows || !tool) {
      throw new Error('未找到导航、列表或定位按钮')
    }
    if (left) {
      await expect(rail.getByRole('button', { name: /显示当前项|Reveal current/i })).toBeVisible()
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(rows.x + 1)
    } else {
      expect(bounds.y).toBeGreaterThanOrEqual(rows.y + rows.height - 1)
      expect(tool.x).toBeGreaterThanOrEqual(bounds.x + bounds.width - 1)
      expect(tool.y + tool.height / 2).toBeGreaterThanOrEqual(bounds.y)
      expect(tool.y + tool.height / 2).toBeLessThanOrEqual(bounds.y + bounds.height)
    }
    return `项目墙和版本工作区可见。活动入口 ${await inbox.count()} 个，主进程读回两项均${left ? '开启' : '关闭'}。导航左上角 (${bounds.x}, ${bounds.y})，列表左上角 (${rows.x}, ${rows.y})，显示当前项位于 (${tool.x}, ${tool.y})。`
  }

  return {
    rail,
    footer,
    workspace,
    wall,
    left: () => measure(true),
    async close() {
      await toggle.click()
      await expect(list).toBeHidden()
      await expect(reveal).toBeHidden()
      await expect(wall).toBeInViewport()
      return `列表可见为 ${await list.isVisible()}，显示当前项可见为 ${await reveal.isVisible()}，项目墙仍在左栏。`
    },
    async bottom() {
      await toggle.click()
      await expect(list).toBeVisible()
      await nav.getByRole('button', { name: /^(设置|Settings)$/i }).click()
      const settings = page.locator('[data-settings-sidebar]')
      await settings.getByRole('button', { name: /^(实验性|Experimental)$/i }).click()
      const appRail = page.getByRole('switch', { name: /^(切换应用栏|Toggle app rail)$/i })
      await expect(appRail).toBeChecked()
      const activityWasOn = await page.evaluate(
        () => window.__store!.getState().settings?.experimentalActivityCenter
      )
      expect(activityWasOn, '关闭应用栏前活动中心应已开启').toBe(true)
      await appRail.click()
      await expect(appRail).not.toBeChecked()
      await expect
        .poll(() =>
          page.evaluate(() => {
            const settings = window.__store!.getState().settings
            return [settings?.experimentalAppRail, settings?.experimentalActivityCenter]
          })
        )
        .toEqual([false, false])
      await settings.getByRole('button', { name: /^(返回应用|Back to app)$/i }).click()
      await expect(list).toBeVisible()
      return `${await measure(false)}操作前应用栏和活动中心均开启，操作后均关闭。`
    }
  }
}

export async function twoProjectRows(page: Page, projects: { A: string; B: string }) {
  await handleStatusNotice(page)
  for (const dir of Object.values(projects)) {
    const sibling = `${dir}-draft`
    execFileSync(
      'git',
      [
        '-C',
        dir,
        '-c',
        `core.hooksPath=${path.join(dir, 'no-hooks')}`,
        'worktree',
        'add',
        '-b',
        'draft',
        sibling
      ],
      { windowsHide: true }
    )
  }
  await projectLinks(page, projects)
  const paths = [projects.A, projects.B].map((dir) => dir.replaceAll('\\', '/'))
  // 项目 A 在 Electron 启动后才新增草稿，项目 B 也可能先返回只有主树的快照。
  for (const dir of paths) {
    const name = dir.split('/').pop()
    await page.evaluate(async (dir) => {
      const state = window.__store!.getState()
      const repo = state.repos.find((r) => r.path.replaceAll('\\', '/') === dir)
      if (!repo) {
        throw new Error('未加载测试项目')
      }
      await state.updateRepo(repo.id, { externalWorktreeVisibility: 'show' })
    }, dir)
    await expect
      .poll(
        () =>
          page.evaluate(async (dir) => {
            const store = window.__store!
            const repo = store.getState().repos.find((r) => r.path.replaceAll('\\', '/') === dir)!
            await store.getState().fetchWorktrees(repo.id)
            const trees = store.getState().worktreesByRepo[repo.id] ?? []
            return {
              main: trees.some((t) => t.isMainWorktree),
              draft: trees.some((t) => t.path.replaceAll('\\', '/') === `${dir}-draft`)
            }
          }, dir),
        { message: `等待 ${name} 发现主树和草稿`, timeout: 20000 }
      )
      .toEqual({ main: true, draft: true })
  }
  const repos = await page.evaluate(async (paths) => {
    const store = window.__store!
    const result = []
    store.getState().setGroupBy('repo')
    await store.getState().updateSettingsOrThrow({ showPinnedWorktreesInGroups: false })
    for (const dir of paths) {
      const repo = store.getState().repos.find((r) => r.path.replaceAll('\\', '/') === dir)
      if (!repo) {
        throw new Error('未加载测试项目')
      }
      const trees = store.getState().worktreesByRepo[repo.id]
      const main = trees.find((w) => w.isMainWorktree)
      const draft = trees.find((w) => w.path.replaceAll('\\', '/') === `${dir}-draft`)
      if (!main || !draft) {
        throw new Error('未加载主工作树或草稿')
      }
      const saved = await store
        .getState()
        .updateWorktreeMeta(
          draft.id,
          { isPinned: true },
          { executionHostId: draft.hostId ?? 'local' }
        )
      if (!saved.ok) {
        throw new Error(saved.error)
      }
      result.push({ id: repo.id, main: main.id, draft: draft.id, name: repo.displayName })
    }
    return result
  }, paths)
  const sidebar = page.locator('[data-worktree-sidebar-container]')
  const trigger = page.getByRole('button', { name: /^(工作区选项|Workspace options)/i })
  const menu = page.getByRole('menu').filter({ hasText: /分组依据|Group by/i })
  const filters = () => page.evaluate(() => window.__store!.getState().filterRepoIds)
  const originalSections = new Map<string, string>()
  async function check(filtered: boolean) {
    await expect.poll(filters).toEqual(filtered ? [repos[0].id] : [])
    const rows = sidebar.locator('[role=option][data-worktree-id]')
    await expect(rows).toHaveCount(filtered ? 2 : 4)
    const allIds = repos.flatMap(({ main, draft }) => [main, draft])
    await expect
      .poll(() =>
        page.evaluate((ids) => {
          const state = window.__store!.getState()
          return ids.map((id) => {
            const tree = state.getKnownWorktreeById(id)
            return tree && Boolean(tree.isPinned)
          })
        }, allIds)
      )
      .toEqual(repos.flatMap(() => [false, true]))
    const labels: string[] = []
    for (const repo of repos) {
      for (const id of [repo.main, repo.draft]) {
        const row = rows.and(page.locator(`[data-worktree-id="${id}"]`))
        if (filtered && repo === repos[1]) {
          await expect(row).toHaveCount(0)
          continue
        }
        await expect(row).toBeInViewport()
        const pinned = id === repo.draft
        await expect(row).toHaveAttribute(
          'data-worktree-section-key',
          pinned ? /^pinned$/ : /^(?!pinned$).+/
        )
        const section = (await row.getAttribute('data-worktree-section-key'))!
        if (!originalSections.has(id)) {
          originalSections.set(id, section)
        }
        expect(section, `${repo.name} 应保留原分组`).toBe(originalSections.get(id))
        labels.push(
          `${repo.name}${pinned ? ' 已固定' : ' 普通'}「${await row
            .locator('[data-worktree-title-inline-rename]')
            .innerText()}」`
        )
      }
    }
    return `两项目均仅固定草稿。列表共 ${await rows.count()} 行，${labels.join('、')}。`
  }
  async function choose(clear: boolean) {
    await trigger.click()
    const projectsItem = menu
      .getByRole('menuitem')
      .filter({ has: page.getByText(/^(项目|Projects)$/i) })
    await projectsItem.focus()
    await page.keyboard.press('ArrowRight')
    const popup = page
      .getByRole('menu')
      .filter({ has: page.getByRole('button', { name: /^(清除|Clear)$/i }) })
    const choice = clear
      ? popup.getByRole('button', { name: /^(清除|Clear)$/i })
      : popup.getByText(repos[0].name, { exact: true })
    await choice.click()
    await expect.poll(filters).toEqual(clear ? [] : [repos[0].id])
    if (await popup.isVisible()) {
      await page.keyboard.press('Escape')
    }
    if (await menu.isVisible()) {
      await page.keyboard.press('Escape')
    }
    await expect(menu).toBeHidden()
    return check(!clear)
  }
  return {
    sidebar,
    repos,
    before: () => check(false),
    select: () => choose(false),
    clear: () => choose(true)
  }
}
