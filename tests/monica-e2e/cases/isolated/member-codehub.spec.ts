import { randomUUID } from 'node:crypto'
import {
  copyFileSync,
  existsSync,
  realpathSync,
  mkdirSync,
  readFileSync,
  writeFileSync
} from 'node:fs'
import path from 'node:path'
import { z } from 'zod'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { writeWindowsCliLaunchers } from '../../../e2e/app-fixtures/windows-cli-launchers'
import { evidence } from '../../support/evidence'
import { projectTest } from '../../support/project-links'
import { pointNotes } from '../../support/point-notes'
import { requireOfflineVm } from '../../support/offline-windows-vm'
import { git } from '../../support/version-projects'
import { handleStatusNotice } from '../../support/status-notice'

const change = '在成员乙的第 31 号议题改标题，刷新列表并独立读回两仓'
const restore = '对照甲仓同号议题，回到乙仓恢复原题并再次刷新两仓'
const condition = 'M223/identity/editCodeHub'
const binFor = (a: string) => path.join(path.dirname(a), 'isolated-codehub')
const test = projectTest.extend({
  workbenchAppExtraEnv: {
    WORKBENCH_SHELL: '1',
    VITE_WORKBENCH_SHELL: '1',
    ORCA_PRODUCT_NAME: 'Workbench'
  },
  workbenchAppExtraArgs: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost'],
  // projects depends on this hook. Reject an unsafe environment before its first Git command.
  registerPostElectronShutdownCleanup: async ({ registerPostElectronShutdownCleanup }, provide) => {
    requireOfflineVm('M223-03')
    if (
      Object.entries(process.env).some(
        ([key, value]) =>
          value &&
          /^(?:CODEHUB_|GH_|GITHUB_TOKEN|GIT_ASKPASS|GIT_CONFIG_COUNT|GIT_CONFIG_PARAMETERS|NODE_OPTIONS|SSH_AUTH_SOCK|ORCA_CLI_COMMAND)/i.test(
            key
          )
      )
    ) {
      throw new Error('仅在未注入账号、代理命令或 Git 配置的专机运行')
    }
    await provide(registerPostElectronShutdownCleanup)
  },
  launchEnv: async ({ projects }, provide) => {
    const bin = binFor(projects.A)
    mkdirSync(bin)
    // Unregistered members are accepted only under an enterprise host identity.
    // It is a CLI argument on an offline VM. No service or token is used.
    const host = `codehub-fixture-${randomUUID()}.huawei.com`
    writeFileSync(path.join(bin, 'host.txt'), host, { flag: 'wx' })
    for (const dir of [projects.A, projects.B]) {
      const name = path.basename(dir)
      const remote = `https://${host}/fixture/${name}`
      git(dir, 'remote', 'add', 'origin', `${remote}.git`)
      writeFileSync(
        path.join(bin, `${name}.json`),
        JSON.stringify({
          iid: 31,
          title: dir === projects.A ? 'Alpha original' : 'Beta original',
          description: `Body for ${name} 31`,
          state: 'opened',
          web_url: `${remote}/issues/31`,
          updated_at: '2026-01-01T00:00:00Z'
        }),
        { flag: 'wx' }
      )
    }
    copyFileSync(
      path.join(__dirname, 'member-codehub.cjs'),
      path.join(bin, 'codehub-cli-fixture.cjs')
    )
    writeFileSync(path.join(bin, 'gh-fixture.cjs'), 'process.exitCode = 1', { flag: 'wx' })
    writeWindowsCliLaunchers(bin, ['gh', 'codehub-cli'])
    const key = Object.keys(process.env).find((k) => k.toLowerCase() === 'path') ?? 'Path'
    const paths = (process.env[key] ?? '')
      .split(';')
      .filter(
        (d) =>
          path.isAbsolute(d) &&
          !d.includes('%') &&
          !['gh', 'codehub-cli'].some((name) =>
            ['', '.exe', '.cmd', '.bat', '.com', '.ps1'].some((ext) =>
              existsSync(path.join(d, name + ext))
            )
          )
      )
    const proxy = 'http://127.0.0.1:1'
    await provide({
      [key]: [bin, ...paths].join(';'),
      GH_CONFIG_DIR: path.join(bin, 'gh'),
      GIT_ALLOW_PROTOCOL: 'file',
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_GLOBAL: path.join(bin, 'gitconfig'),
      GIT_TERMINAL_PROMPT: '0',
      HTTPS_PROXY: proxy,
      HTTP_PROXY: proxy,
      NO_PROXY: 'localhost,127.0.0.1'
    })
  }
})
const record = z.object({
  iid: z.literal(31),
  title: z.string(),
  description: z.string(),
  web_url: z.string(),
  state: z.literal('opened')
})
const logRow = z.object({
  action: z.string(),
  project: z.string(),
  iid: z.literal(31),
  title: z.string()
})

test(
  'M223-03 · 在成员仓编辑 CodeHub 议题标题，刷新后同号议题互不影响',
  {
    annotation: [
      ...pointNotes('M223', { 'identity/editCodeHub': [change, restore] }),
      { type: '环境', description: '离线命令行专机' },
      { type: '场景', description: '甲乙两个 CodeHub 仓都有第 31 号议题，乙只随父项目导入。' },
      {
        type: '前提',
        description:
          '断网 Windows 虚拟机专用非管理员，已准备同版 Workbench E2E 构建与 .NET Framework 编译器。两个临时仓和离线服务数据均可销毁。'
      },
      {
        type: '范围',
        description:
          '真实桌面详情改题、刷新、主进程路由和命令执行。以离线 CLI 代替提供方，独立核对两份数据及写入顺序，未登录或连接真实 CodeHub。'
      }
    ]
  },
  async ({ workbenchPage: page, projects, electronApp }, info) => {
    await handleStatusNotice(page)
    const bin = binFor(projects.A)
    const root = await electronApp.evaluate(({ app }) => ({
      home: app.getPath('home'),
      profile: app.getPath('userData')
    }))
    expect(path.basename(root.profile)).toMatch(/^workbench-e2e-userdata-/)
    expect(realpathSync.native(root.home)).toBe(
      realpathSync.native(path.join(root.profile, 'home'))
    )
    const read = (name: string) =>
      record.parse(JSON.parse(readFileSync(path.join(bin, `${name}.json`), 'utf8')))
    const events = () => {
      const file = path.join(bin, 'access.jsonl')
      return existsSync(file)
        ? readFileSync(file, 'utf8')
            .trim()
            .split(/\r?\n/)
            .filter(Boolean)
            .map((line) => logRow.parse(JSON.parse(line)))
        : []
    }
    const alpha = read('project-A'),
      beta = read('project-B')
    const registered = async () =>
      page.evaluate(async () => (await window.api.repos.list()).map((r) => r.displayName).sort())
    const imported = await page.evaluate(
      (args) =>
        window.__store!.getState().importNestedRepos({
          ...args,
          mode: 'project',
          groupName: 'Business',
          runtimeEnvironmentId: null
        }),
      { parentPath: path.dirname(projects.A), projectPaths: [projects.A, projects.B] }
    )
    expect(imported).toMatchObject({ importedCount: 1, failedCount: 0 })
    expect(await registered()).toEqual(['Business', 'project-A'])
    await expect
      .poll(() =>
        page.evaluate(async () => {
          await window.__store!.getState().fetchRepos({ runtimeEnvironmentId: null })
          const s = window.__store!.getState()
          const parent = s.repos.find((r) => r.kind === 'folder' && r.displayName === 'Business')
          const setup = s.projectHostSetups.find((h) => h.repoId === parent?.id)
          return s.projects
            .find((p) => p.id === setup?.projectId)
            ?.members?.some((m) => m.kind === 'git' && !m.repoId && m.displayName === 'project-B')
        })
      )
      .toBe(true)
    const filters = page.locator('[data-contextual-tour-target="tasks-search-presets"]')
    const picker = filters.getByRole('combobox', { name: /^(项目|Projects)$/ })
    const menu = page.getByRole('dialog').filter({ has: page.getByRole('combobox') })
    const row = (title: string) => page.getByRole('heading', { name: title, exact: true })
    const heading = page.locator('h1').filter({ hasText: '#31' })
    const back = async () => {
      await heading
        .locator('xpath=../../..')
        .getByRole('button', { name: /^(议题|Issues)$/ })
        .click()
      await expect(heading).toBeHidden()
    }
    const select = async (from: string, to: string) => {
      await picker.click()
      await menu.getByRole('button', { name: new RegExp(to) }).click()
      await menu.getByRole('button', { name: new RegExp(from) }).click()
      if (await menu.isVisible()) {
        await page.keyboard.press('Escape')
      }
      await expect(picker).toContainText(to)
      await expect(picker).not.toContainText(from)
    }
    const refreshed = async (project: string, title: string) => {
      const n = events().length
      await filters.getByRole('button', { name: /^(刷新\s*CodeHub|Refresh CodeHub)$/i }).click()
      await expect
        .poll(() => events().slice(n), { timeout: 30000 })
        .toContainEqual({ action: 'list', project, iid: 31, title })
      await expect(row(title)).toBeVisible()
    }
    const edit = async (before: string, title: string) => {
      await row(before).click()
      await expect(heading).toContainText(before)
      await expect(page.getByText(beta.description, { exact: true })).toBeVisible()
      await heading.getByRole('button', { name: /编辑标题|修改标题|Edit title/i }).click()
      const editor = page
        .locator('form')
        .filter({ has: page.locator('button[type="submit"]') })
        .locator('input.h-10:visible')
      await expect(editor).toHaveValue(before)
      await editor.fill(title)
      requireOfflineVm('M223-03')
      await editor.press('Enter')
      await expect(heading).toContainText(title, { timeout: 20000 })
      await back()
      await refreshed('project-B', title)
      await expect(row(before)).toHaveCount(0)
      expect(read('project-A')).toEqual(alpha)
      expect(read('project-B')).toEqual({ ...beta, title })
      expect(await registered()).toEqual(['Business', 'project-A'])
    }
    const writes = () => {
      expect(existsSync(path.join(bin, 'invalid-target'))).toBe(false)
      return events().filter((e) => e.action === 'update' || e.action === 'rejected')
    }
    const changed = { action: 'update', project: 'project-B', iid: 31, title: 'Beta revised' }
    const proof = await evidence(page, info)
    try {
      await proof.check(
        change,
        '刷新后乙显示新标题，甲保留原题。只有乙收到一次改题命令。',
        row(changed.title),
        async () => {
          await page.locator('[data-contextual-tour-target="sidebar-tasks"]').click()
          await expect(row(alpha.title)).toBeVisible({ timeout: 30000 })
          await select('project-A', 'project-B')
          await expect(row(beta.title)).toBeVisible()
          await expect(row(alpha.title)).toHaveCount(0)
          await edit(beta.title, changed.title)
          expect(writes()).toEqual([changed])
          return '乙仓 #31 已改题，甲仓 #31 的标题、正文和链接未变。'
        },
        [condition]
      )
      await proof.check(
        restore,
        '甲仍是原题。乙恢复原题后两份记录均与最初一致，两次写入只指向乙。',
        row(alpha.title),
        async () => {
          await select('project-B', 'project-A')
          await refreshed('project-A', alpha.title)
          await row(alpha.title).click()
          await expect(page.getByText(alpha.description, { exact: true })).toBeVisible()
          await back()
          await select('project-A', 'project-B')
          await refreshed('project-B', changed.title)
          await edit(changed.title, beta.title)
          await select('project-B', 'project-A')
          await refreshed('project-A', alpha.title)
          expect(writes()).toEqual([changed, { ...changed, title: beta.title }])
          expect([read('project-A'), read('project-B')]).toEqual([alpha, beta])
          return '甲的正文和标题始终正确。乙已恢复原题，命令记录仅有乙的两次改题。'
        },
        [condition]
      )
    } finally {
      await info.attach('离线命令记录', {
        body: JSON.stringify(events()),
        contentType: 'application/json'
      })
      await proof.close()
    }
  }
)
