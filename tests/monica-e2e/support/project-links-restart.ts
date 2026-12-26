import { readFileSync } from 'node:fs'
import path from 'node:path'
import type { Page } from '@playwright/test'
import { expect } from '../../e2e/app-fixtures/workbench-app'
import { withRestart } from './restart'
import { attachRepoAndOpenTerminal } from '../../e2e/desktop/electron-fixtures/orca-restart'
import { QuickLinksDocumentSchema } from '../../../src/shared/workbench/quick-links'
import { projectTest } from './project-links'

type Project = 'A' | 'B'
type Projects = Record<Project, string>
const updated = { name: '新版手册', url: 'https://example.com/manual-v2' }

function savedLinks(dir: string): { id: string; name: string; url: string }[] {
  const raw: unknown = JSON.parse(readFileSync(path.join(dir, '.bw', 'quick-links.json'), 'utf8'))
  return QuickLinksDocumentSchema.parse(raw).links
}

export function manualId(dir: string) {
  const [manual] = savedLinks(dir)
  expect(manual.id).toEqual(expect.stringMatching(/\S/))
  return manual.id
}

export const restartTest = projectTest.extend<{
  restart: { page: Page; reopen: (id: string) => Promise<Page> }
}>({
  restart: async ({ projects }, provideFixture, info) => {
    await withRestart(info, async (shell) => {
      await attachRepoAndOpenTerminal(shell.page, projects.A)
      await provideFixture({
        get page() {
          return shell.page
        },
        async reopen(id) {
          return shell.restart(() => {
            const savedA = savedLinks(projects.A)
            const savedB = savedLinks(projects.B)
            expect(savedA).toEqual([{ id, ...updated }])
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

export function maintenance(page: Page, projects: Projects, id: string) {
  const trigger = page.getByRole('button', { name: /^(Quick Links|常用链接)[,，]/ })
  const panel = page.getByRole('dialog').filter({ hasText: /Quick Links|常用链接/ })
  const rows = panel.locator('[role="button"]')

  async function verify(key: Project) {
    const count = key === 'A' ? 1 : 0
    await expect(trigger).toHaveAttribute('aria-label', new RegExp(`[,，]\\s*${count}$`))
    await expect(rows).toHaveCount(count)
    if (key === 'A') {
      await expect(rows.getByText(updated.name, { exact: true })).toBeVisible()
      await expect(rows.getByText('example.com/manual-v2', { exact: true })).toBeVisible()
    } else {
      await expect(
        panel.getByText(/No quick links yet|暂无常用链接|还没有常用链接|尚无常用链接/)
      ).toBeVisible()
    }
    await expect
      .poll(() => savedLinks(projects[key]))
      .toEqual(key === 'A' ? [{ id, ...updated }] : [])
    await expect(
      panel.getByText(
        /Quick links file could not be read|常用链接.*(无法读取|读取失败)|无法读取常用链接/i
      )
    ).toHaveCount(0)
    const saved = savedLinks(projects[key])
    const detail = saved.map(({ name, url }) => `${name} ${url}`).join('、')
    return `项目 ${key} 显示 ${await rows.count()} 条链接，文件中有 ${saved.length} 条。${detail}`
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
      await rows.hover()
      await rows.getByRole('button', { name: /^(Edit|编辑)$/ }).click()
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
      const remove = rows.getByRole('button', { name: /^(Delete|删除)$/ })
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
        await expect(rows).toHaveCount(1)
        await expect(rows.getByText('发布记录', { exact: true })).toBeVisible()
        await expect(rows.getByText('example.com/releases', { exact: true })).toBeVisible()
        await expect(trigger).toHaveAttribute('aria-label', /[,，]\s*1$/)
        return '项目 B 的发布记录仍在，计数为 1。'
      }
      return verify(key)
    }
  }
}
