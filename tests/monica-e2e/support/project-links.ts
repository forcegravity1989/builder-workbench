import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { Page } from '@playwright/test'
import { expect } from '../../e2e/app-fixtures/workbench-app'
import { test } from './evidence'

type Projects = { A: string; B: string }
type Project = keyof Projects
const links = {
  A: { name: '产品手册', url: 'https://example.com/manual' },
  B: { name: '发布记录', url: 'https://example.com/releases' }
}

// The shared E2E repository can outlive this test. Own both writable projects until Electron exits.
export const projectTest = test.extend<{ projects: Projects }>({
  minimumSeededWorktreeCount: 1,
  projects: async ({ registerPostElectronShutdownCleanup }, provideFixture) => {
    const root = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), 'monica-links-')))
    registerPostElectronShutdownCleanup(async () => {
      rmSync(root, { recursive: true, force: true, maxRetries: 3 })
    })
    const projects = { A: path.join(root, 'project-A'), B: path.join(root, 'project-B') }
    for (const dir of Object.values(projects)) {
      execFileSync('git', ['init', '--initial-branch=main', dir], { windowsHide: true })
      execFileSync(
        'git',
        [
          '-C',
          dir,
          '-c',
          'commit.gpgSign=false',
          '-c',
          `core.hooksPath=${path.join(root, 'no-hooks')}`,
          '-c',
          'user.name=Monica E2E',
          '-c',
          'user.email=e2e@example.com',
          'commit',
          '--allow-empty',
          '-m',
          'Seed project'
        ],
        { windowsHide: true }
      )
    }
    await provideFixture(projects)
  },
  seededRepoPath: async ({ projects }, provideFixture) => provideFixture(projects.A)
})

export async function projectLinks(page: Page, projects: Projects) {
  const trigger = page.getByRole('button', { name: /^(Quick Links|常用链接)[,，]/ })
  const panel = page.getByRole('dialog').filter({ hasText: /Quick Links|常用链接/ })
  const rows = panel.locator('[role="button"]')
  const file = (key: Project) => path.join(projects[key], '.bw', 'quick-links.json')
  const repoIds = await page.evaluate(async (dir) => {
    const A = window.__store!.getState().activeRepoId
    if (!A) {
      throw new Error('未选中项目 A')
    }
    const result = await window.api.repos.add({ path: dir })
    if ('error' in result) {
      throw new Error(result.error)
    }
    return { A, B: result.repo.id }
  }, projects.B)
  expect(repoIds.A).not.toBe(repoIds.B)
  await expect
    .poll(() =>
      page.evaluate(async (id) => {
        const store = window.__store!
        await store.getState().fetchRepos({ runtimeEnvironmentId: null })
        await store.getState().fetchWorktrees(id)
        return store.getState().worktreesByRepo[id]?.some((tree) => tree.isMainWorktree)
      }, repoIds.B)
    )
    .toBe(true)

  async function select(key: Project) {
    if (await panel.isVisible()) {
      await trigger.click()
    }
    await expect(panel).toBeHidden()
    const repoId = repoIds[key]
    const id = await page.evaluate((repo) => {
      const tree = window.__store!.getState().worktreesByRepo[repo]?.find((w) => w.isMainWorktree)
      if (!tree) {
        throw new Error('找不到项目主工作树')
      }
      return tree.id
    }, repoId)
    await page.locator(`[data-worktree-sidebar] [role=option][data-worktree-id="${id}"]`).click()
    await page.waitForFunction(
      ({ repoId, id }) => {
        const state = window.__store!.getState()
        return state.activeRepoId === repoId && state.activeWorktreeId === id
      },
      { repoId, id }
    )
    await trigger.click()
    await expect(panel).toBeVisible()
  }

  async function empty(key: Project) {
    await select(key)
    await expect(
      panel.getByText(/No quick links yet|暂无常用链接|还没有常用链接|尚无常用链接/)
    ).toBeVisible()
    await expect(rows).toHaveCount(0)
    await expect(trigger).toHaveAttribute('aria-label', /[,，]\s*0$/)
    expect(existsSync(file(key)), `项目 ${key} 不应已有链接文件`).toBe(false)
    return `项目 ${key} 显示空列表，计数为 0，磁盘上没有常用链接文件。`
  }

  async function verify(key: Project, saved: Project[]) {
    const { name, url } = links[key]
    await expect(rows).toHaveCount(1)
    await expect(rows.getByText(name, { exact: true })).toBeVisible()
    await expect(rows.getByText(url.slice('https://'.length), { exact: true })).toBeVisible()
    await expect(trigger).toHaveAttribute('aria-label', /[,，]\s*1$/)
    for (const project of saved) {
      await expect
        .poll(
          () => existsSync(file(project)) && JSON.parse(readFileSync(file(project), 'utf8')).links,
          { message: `独立核对项目 ${project} 的链接文件` }
        )
        .toEqual([expect.objectContaining(links[project])])
    }
    return `项目 ${key} 只显示「${name}」，计数为 1。项目文件中的地址为 ${url}。`
  }
  return {
    panel,
    empty,
    async add(key: Project) {
      const { name, url } = links[key]
      await panel.getByRole('button', { name: /^(Add|添加|新增)$/ }).click()
      await panel.getByPlaceholder(/^(Name|名称)$/).fill(name)
      await panel.getByPlaceholder('https://example.com').fill(url)
      await panel.getByRole('button', { name: /^(Save|保存)$/ }).click()
      return verify(key, key === 'A' ? ['A'] : ['A', 'B'])
    },
    async revisit(key: Project) {
      await select(key)
      return verify(key, ['A', 'B'])
    }
  }
}
