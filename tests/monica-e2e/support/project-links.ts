import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { QuickLinksDocumentSchema, type QuickLink } from '../../../src/shared/workbench/quick-links'
import type { ElectronApplication, Locator, Page } from '@playwright/test'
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
    // Git applies these variables even to commands scoped with -C. Check before the first init.
    const redirected = [
      'GIT_DIR',
      'GIT_WORK_TREE',
      'GIT_INDEX_FILE',
      'GIT_COMMON_DIR',
      'GIT_OBJECT_DIRECTORY'
    ].find((name) => process.env[name])
    if (redirected) {
      throw new Error(`请在没有设置 ${redirected} 的独立终端运行临时仓库用例。`)
    }
    const root = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), 'monica-links-')))
    registerPostElectronShutdownCleanup(async () => {
      // On Windows a child may hold the project directory briefly after Electron exits.
      await expect(() => rmSync(root, { recursive: true, force: true })).toPass({
        intervals: [250, 500, 750, 1000],
        timeout: 10_000
      })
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

export type SavedLinks = (dir: string) => QuickLink[]

// Read the launched app's file directly, independent of the IPC, renderer cache and production key helper.
export async function savedProjectLinks(
  app: ElectronApplication,
  legacy?: { dir: string; text: string }
): Promise<SavedLinks> {
  const root = realpathSync.native(await app.evaluate(({ app }) => app.getPath('userData')))
  expect(path.dirname(root)).toBe(realpathSync.native(os.tmpdir()))
  expect(path.basename(root)).toMatch(/^(workbench-e2e-userdata|orca-e2e-restart)-[a-zA-Z0-9]+$/)
  const file = path.join(root, 'orca-quick-links.json')
  return (dir) => {
    const old = path.join(dir, '.bw', 'quick-links.json')
    if (legacy?.dir === dir) {
      expect(readFileSync(old, 'utf8')).toBe(legacy.text)
    } else {
      expect(existsSync(old)).toBe(false)
    }
    const local = dir.replaceAll('\\', '/')
    const key = JSON.stringify([null, process.platform === 'win32' ? local.toLowerCase() : local])
    const data = JSON.parse(readFileSync(file, 'utf8'))
    expect(data.schemaVersion).toBe(1)
    const { links: entries } = QuickLinksDocumentSchema.parse(data.projects[key])
    expect(new Set(entries.map((entry) => entry.id)).size).toBe(entries.length)
    expect(entries).toContainEqual({
      id: 'ql_default_emeeting',
      name: '会议空间',
      url: 'https://w3.huawei.com/emeeting/#/'
    })
    expect(entries).toContainEqual({
      id: 'ql_default_w3',
      name: 'W3 登录',
      url: 'https://w3.huawei.com/next/indexa.html'
    })
    return entries.filter(({ id }) => id !== 'ql_default_w3' && id !== 'ql_default_emeeting')
  }
}

export async function checkLinkRows(rows: Locator, trigger: Locator, custom: number) {
  await expect(rows).toHaveCount(custom + 2)
  await expect(rows.getByText('会议空间', { exact: true })).toBeVisible()
  await expect(rows.getByText('W3 登录', { exact: true })).toBeVisible()
  await expect(trigger).toHaveAttribute('aria-label', new RegExp(`[,，]\\s*${custom + 2}$`))
}

export async function projectLinks(page: Page, projects: Projects, read?: SavedLinks) {
  const trigger = page.getByRole('button', { name: /^(Quick Links|常用链接)[,，]/ })
  const panel = page.getByRole('dialog').filter({ hasText: /Quick Links|常用链接/ })
  const rows = panel.locator('[role="button"]')
  function saved(key: Project) {
    if (!read) {
      throw new Error('核对常用链接需要当前隔离应用目录')
    }
    return read(projects[key])
  }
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

  async function defaults(key: Project) {
    await select(key)
    await checkLinkRows(rows, trigger, 0)
    await expect(() => expect(saved(key)).toEqual([])).toPass({ timeout: 10000 })
    return `项目 ${key} 的列表和应用数据都只有两条默认链接，工作树无旧文件。`
  }

  async function verify(key: Project, written: Project[]) {
    const { name, url } = links[key]
    await checkLinkRows(rows, trigger, 1)
    await expect(rows.getByText(name, { exact: true })).toBeVisible()
    await expect(rows.getByText(url.slice('https://'.length), { exact: true })).toBeVisible()
    for (const project of written) {
      await expect(() => {
        expect(saved(project), `独立核对应用数据中的项目 ${project}`).toEqual([
          expect.objectContaining(links[project])
        ])
      }).toPass({ timeout: 10000 })
    }
    return `项目 ${key} 仅有一条自定义链接「${name}」，含默认项共 3 条。应用数据中的地址为 ${url}。`
  }
  return {
    panel,
    repoIds,
    defaults,
    async migrated(id: string) {
      await select('A')
      await verify('A', ['A'])
      expect(saved('A')).toEqual([{ id, ...links.A }])
      return '原文件内容未变，应用数据保留原手册编号和地址，列表含两条默认项及一条手册。'
    },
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
