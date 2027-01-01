import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { evidence } from '../../support/evidence'
import { projectTest } from '../../support/project-links'
import { withRestart, type RestartShell } from '../../support/restart'
import { handleStatusNotice } from '../../support/status-notice'
import { notes } from '../../support/version-projects'

const test = projectTest.extend<{ shell: RestartShell }>({
  shell: async ({ browserName }, provideFixture, info) => {
    expect(browserName).toBe('chromium')
    await withRestart(info, provideFixture, 'empty')
  },
  workbenchPage: async ({ shell }, provideFixture) => provideFixture(shell.page)
})
const fresh = '退出初始引导，查看左侧导航和活动中心'
const first = '从空项目墙添加本机 Git 项目 A'
const regular = '再次添加本机 Git 项目 B'
const folder = '返回项目墙并添加普通文件夹'
const inspect = '返回项目墙，对照项目 A 与普通文件夹的项目信息入口'

test(
  'M024-01 · 空墙首次添加后留在墙上，再添加进入对应工作区，文件夹没有仓库名片',
  notes(
    'M024',
    { 'add/first': first, 'add/regular': regular, 'add/folder': [folder, inspect] },
    '从全新配置查看导航，连续接入两个仓库和一个普通文件夹。',
    '新桌面配置没有项目。隔离目录有两个临时 Git 仓库和一个非 Git 文件夹。',
    '仅替换原生目录对话框返回值，真实点击浏览、登记、进入和返回。不核对系统选取器和远端。',
    true,
    { M036: { 'upgrade/fresh': fresh } }
  ),
  async ({ shell, projects }, info) => {
    const { page, app } = shell
    const plain = path.join(path.dirname(projects.A), 'plain-fixture')
    mkdirSync(plain)
    const rail = page.locator('[data-workbench-rail]')
    const wall = page.locator('[data-screen="wall"]')
    const active = page.locator(
      '[data-worktree-sidebar-container] [role="option"][data-worktree-id][aria-current="page"]'
    )
    async function open() {
      if (!(await wall.isVisible())) {
        await rail.getByRole('button', { name: '项目墙', exact: true }).click()
      }
      await expect(wall).toBeVisible()
    }
    async function add(dir: string, kind: 'git' | 'folder') {
      await app.evaluate(({ dialog }, dir) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir], bookmarks: [] })
      }, dir)
      const addButton =
        dir === projects.A
          ? wall.locator('.empty-center').getByRole('button', { name: '添加项目' })
          : wall.locator('[data-workbench-onboard]')
      await addButton.click()
      const dialog = page.getByRole('dialog', { name: /^(添加项目|Add a project)$/i })
      await dialog.getByRole('button', { name: /Browse folder|浏览文件夹/ }).click()
      if (kind === 'folder') {
        await page.waitForFunction(
          () =>
            window.__store!.getState().activeModal === 'confirm-non-git-folder' ||
            window.__store!.getState().repos.some((repo) => repo.kind === 'folder')
        )
        if (
          await page.evaluate(
            () => window.__store!.getState().activeModal === 'confirm-non-git-folder'
          )
        ) {
          await page.getByRole('button', { name: /^(作为文件夹打开|Open as Folder)$/i }).click()
        }
      }
      await expect(dialog).toBeHidden()
      const saved = async () =>
        (await page.evaluate(() => window.api.repos.list())).filter(
          (repo) => path.relative(dir, repo.path) === ''
        )
      await expect.poll(async () => (await saved()).length).toBe(1)
      const [repo] = await saved()
      expect(repo.kind).toBe(kind)
      expect(repo.runtimeEnvironmentId ?? null).toBeNull()
      return repo.id
    }
    const card = (id: string) => wall.locator(`.pcard[data-workbench-project-id="${id}"]`)
    async function entered(id: string) {
      await expect(wall).toBeHidden()
      await expect(active).toBeVisible()
      await expect
        .poll(() =>
          active.evaluate((el, id) => {
            const s = window.__store!.getState()
            const tree = s.worktreesByRepo[id]?.find((t) => t.id === s.activeWorktreeId)
            return (
              tree &&
              tree.id === el.getAttribute('data-worktree-id') &&
              (tree.hostId ?? 'local') === 'local' &&
              (tree.isMainWorktree || s.repos.find((r) => r.id === id)?.kind === 'folder')
            )
          }, id)
        )
        .toBe(true)
      return `当前本机工作区「${await active.innerText()}」。`
    }
    const proof = await evidence(page, info)
    let a = '',
      f = ''
    try {
      await proof.check(
        fresh,
        '新配置的应用栏和活动中心均开启，左栏有项目墙。',
        rail,
        async () => {
          await expect(page.locator('[data-onboarding-modal]')).toBeVisible()
          await page.keyboard.press('Escape')
          await page.getByRole('button', { name: /^(退出引导|Exit onboarding)$/i }).click()
          await handleStatusNotice(page)
          await expect(rail.locator('[data-app-rail-item="activity"]')).toBeInViewport()
          await expect(rail.getByRole('button', { name: '项目墙', exact: true })).toBeInViewport()
          const settings = await page.evaluate(() => window.api.settings.get())
          expect(settings).toMatchObject({
            experimentalAppRail: true,
            experimentalActivityCenter: true
          })
          return `应用栏与活动中心读回分别为 ${settings.experimentalAppRail}、${settings.experimentalActivityCenter}。`
        },
        ['M036/upgrade/fresh']
      )
      await page.evaluate(() => {
        const state = window.__store!.getState()
        state.markContextualToursSeen([
          'workbench-wall',
          'workbench-workspace',
          'workbench-versions'
        ])
        state.dismissContextualTour('workbench-workspace')
      })
      await open()
      await proof.check(
        first,
        '从零登记到一个项目，出现 A 卡片，未激活新工作树。',
        wall,
        async () => {
          expect(await page.evaluate(() => window.api.repos.list())).toHaveLength(0)
          const current = () => page.evaluate(() => window.__store!.getState().activeWorktreeId)
          const before = await current()
          a = await add(projects.A, 'git')
          await expect(card(a)).toBeVisible()
          expect(await current()).toBe(before)
          return await card(a).innerText()
        },
        ['M024/add/first']
      )
      await proof.check(
        regular,
        '自动进入 B 的本机主工作树。',
        active,
        async () => entered(await add(projects.B, 'git')),
        ['M024/add/regular']
      )
      await proof.check(
        folder,
        '自动进入刚登记的本机文件夹。',
        active,
        async () => {
          await open()
          f = await add(plain, 'folder')
          return entered(f)
        },
        ['M024/add/folder']
      )
      await proof.check(
        inspect,
        '项目 A 有可用总览，文件夹禁用总览且不提供编辑名片。',
        wall,
        async () => {
          await open()
          await expect(card(a).locator('[data-workbench-open-overview]')).toBeEnabled()
          await expect(card(f)).toBeVisible()
          await expect(card(f).locator('[data-workbench-open-overview]')).toBeDisabled()
          await card(f).locator('[data-workbench-edit-charter]').click()
          const settings = page.getByRole('complementary', { name: 'plain-fixture 项目设置' })
          await expect(settings).toBeVisible()
          await expect(settings.getByRole('heading', { name: '项目信息' })).toHaveCount(0)
          await expect(settings.getByRole('button', { name: '编辑项目信息' })).toHaveCount(0)
          return '普通文件夹总览不可用，项目设置中无项目信息和编辑名片入口。'
        },
        ['M024/add/folder']
      )
    } finally {
      await proof.close()
    }
  }
)
