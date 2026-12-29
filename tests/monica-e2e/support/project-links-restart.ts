import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { Page } from '@playwright/test'
import { expect } from '../../e2e/app-fixtures/workbench-app'
import { withRestart } from './restart'
import { attachRepoAndOpenTerminal } from '../../e2e/desktop/electron-fixtures/orca-restart'
import { projectTest, savedProjectLinks, type SavedLinks, checkLinkRows } from './project-links'

type Project = 'A' | 'B'
type Projects = Record<Project, string>
const updated = { name: '新版手册', url: 'https://example.com/manual-v2' }

export const manualId = 'legacy-manual'
const legacy = JSON.stringify({
  schemaVersion: 1,
  links: [{ id: manualId, name: '产品手册', url: 'https://example.com/manual' }]
})

export const restartTest = projectTest.extend<{
  restart: { page: Page; saved: SavedLinks; reopen: () => Promise<Page> }
}>({
  restart: async ({ projects }, provideFixture, info) => {
    await withRestart(info, async (shell) => {
      const saved = await savedProjectLinks(shell.app, { dir: projects.A, text: legacy })
      mkdirSync(path.join(projects.A, '.bw'), { recursive: true })
      writeFileSync(path.join(projects.A, '.bw', 'quick-links.json'), legacy, { flag: 'wx' })
      await attachRepoAndOpenTerminal(shell.page, projects.A)
      await provideFixture({
        saved,
        get page() {
          return shell.page
        },
        async reopen() {
          return shell.restart(() => {
            const savedA = saved(projects.A)
            const savedB = saved(projects.B)
            expect(savedA).toEqual([{ id: manualId, ...updated }])
            expect(savedB).toEqual([])
            return { savedA, savedB }
          })
        }
      })
    })
  },
  // The evidence failure hook needs the current renderer, without starting a separate fixture app.
  workbenchPage: async ({ restart }, provideFixture) => provideFixture(restart.page)
})

export async function activeProject(page: Page) {
  return page.evaluate(() => {
    const { activeRepoId, activeWorktreeId } = window.__store!.getState()
    if (!activeRepoId || !activeWorktreeId) {
      throw new Error('未选中项目及工作树')
    }
    return { repoId: activeRepoId, worktreeId: activeWorktreeId }
  })
}

export function maintenance(page: Page, projects: Projects, savedLinks: SavedLinks) {
  const trigger = page.getByRole('button', { name: /^(Quick Links|常用链接)[,，]/ })
  const panel = page.getByRole('dialog').filter({ hasText: /Quick Links|常用链接/ })
  const rows = panel.locator('[role="button"]')

  async function verify(key: Project) {
    await checkLinkRows(rows, trigger, key === 'A' ? 1 : 0)
    if (key === 'A') {
      await expect(rows.getByText(updated.name, { exact: true })).toBeVisible()
      await expect(rows.getByText('example.com/manual-v2', { exact: true })).toBeVisible()
    } else {
      await expect(rows.getByText('发布记录', { exact: true })).toHaveCount(0)
    }
    await expect.poll(() => savedLinks(projects.A)).toEqual([{ id: manualId, ...updated }])
    if (key === 'B') {
      await expect.poll(() => savedLinks(projects.B)).toEqual([])
    }
    await expect(
      panel.getByText(
        /Quick links file could not be read|常用链接.*(无法读取|读取失败)|无法读取常用链接/i
      )
    ).toHaveCount(0)
    const saved = savedLinks(projects[key])
    const detail = saved.map(({ name, url }) => `${name} ${url}`).join('、')
    return `项目 ${key} 显示 ${await rows.count()} 条链接，应用数据中有 ${saved.length} 条自定义链接，旧版手册文件未改。${detail}`
  }

  async function reopenPanel(key: Project) {
    await trigger.click()
    await expect(panel).toBeHidden()
    await trigger.click()
    await expect(panel).toBeVisible()
    return verify(key)
  }

  return {
    panel,
    async edit() {
      const manual = rows.filter({ has: page.getByText('产品手册', { exact: true }) })
      await manual.hover()
      await manual.getByRole('button', { name: /^(Edit|编辑)$/ }).click()
      const name = panel.getByPlaceholder(/^(Name|名称)$/)
      const url = panel.getByPlaceholder('https://example.com')
      await expect(name).toHaveValue('产品手册')
      await expect(url).toHaveValue('https://example.com/manual')
      await name.fill(updated.name)
      await url.fill(updated.url)
      await panel.getByRole('button', { name: /^(Save|保存)$/ }).click()
      await verify('A')
      return reopenPanel('A')
    },
    async remove() {
      const remove = rows
        .filter({ has: page.getByText('发布记录', { exact: true }) })
        .getByRole('button', { name: /^(Delete|删除)$/ })
      // Focus reveals the row actions even when the hidden desktop cannot maintain hover.
      await remove.focus()
      await expect(remove).toBeFocused()
      await remove.click({ timeout: 8_000 })
      await verify('B')
      return reopenPanel('B')
    },
    async inspect(
      key: Project,
      original: Awaited<ReturnType<typeof activeProject>>,
      initial = false
    ) {
      if (await panel.isVisible()) {
        await trigger.click()
      }
      await expect(panel).toBeHidden()
      const row = page.locator(
        `[data-worktree-sidebar] [role=option][data-worktree-id="${original.worktreeId}"]`
      )
      await expect(row).toBeVisible({ timeout: 30_000 })
      await row.click()
      await page.waitForFunction(({ repoId, worktreeId }) => {
        const state = window.__store!.getState()
        return state.activeRepoId === repoId && state.activeWorktreeId === worktreeId
      }, original)
      await trigger.click()
      await expect(panel).toBeVisible()
      if (initial) {
        await checkLinkRows(rows, trigger, 1)
        await expect(rows.getByText('发布记录', { exact: true })).toBeVisible()
        await expect(rows.getByText('example.com/releases', { exact: true })).toBeVisible()
        expect(savedLinks(projects.B)).toEqual([
          expect.objectContaining({ name: '发布记录', url: 'https://example.com/releases' })
        ])
        return '项目 B 的发布记录仍在，含默认项共 3 条。'
      }
      return verify(key)
    }
  }
}
