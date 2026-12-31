import { once } from 'node:events'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { workbenchFrameFlags } from '../../../e2e/app-fixtures/workbench-launch-args'
import { createRestartSession } from '../../../e2e/desktop/electron-fixtures/orca-restart'
import { attachGitRepo } from '../../../e2e/golden-journeys/multi-window/multi-window-golden-steps'
import { evidence, observePage } from '../../support/evidence'
import { projectLinks } from '../../support/project-links'
import { taskTest, taskSources, finishTaskSources } from '../../support/task-sources'
import { notes } from '../../support/version-projects'

type Launch = Awaited<ReturnType<ReturnType<typeof createRestartSession>['launch']>>
const test = taskTest().extend<{ shell: { first: Launch; restart: () => Promise<Launch> } }>({
  shell: async ({ seededRepoPath, launchEnv, workbenchAppExtraArgs }, provideFixture, info) => {
    info.setTimeout(180000)
    const session = createRestartSession(info, {
      ...launchEnv,
      WORKBENCH_SHELL: '1',
      VITE_WORKBENCH_SHELL: '1',
      ORCA_BACKGROUND_LAUNCH: '1',
      ORCA_PRODUCT_NAME: 'Workbench'
    })
    let current: Launch | undefined
    async function launch() {
      const opened = await session.launch({
        extraArgs: [...workbenchFrameFlags, ...workbenchAppExtraArgs]
      })
      current = opened
      observePage(info, opened.page)
      expect(await opened.app.evaluate(({ app }) => app.getPath('userData'))).toBe(
        session.userDataDir
      )
      await opened.page.waitForFunction(() => window.__store?.getState().workspaceSessionReady)
      return opened
    }
    try {
      const first = await launch()
      if (!seededRepoPath) {
        throw new Error('缺少隔离仓库')
      }
      const repo = await attachGitRepo(first.page, seededRepoPath, 1)
      await first.page.evaluate(
        (id) => window.__store!.getState().setActiveWorktree(id),
        repo.primaryWorktreeId
      )
      await expect
        .poll(() => first.page.evaluate(() => window.__store!.getState().activeRepoId))
        .toBe(repo.repoId)
      await provideFixture({
        first,
        restart: async () => {
          const proc = first.app.process()
          const exited = once(proc, 'exit')
          await session.close(first.app)
          current = undefined
          await exited
          expect([proc.exitCode, proc.signalCode, proc.killed]).toEqual([0, null, false])
          const second = await launch()
          expect(second.app.process().pid).not.toBe(proc.pid)
          await info.attach('正常退出并复用隔离配置', {
            body: JSON.stringify({
              before: proc.pid,
              exit: proc.exitCode,
              after: second.app.process().pid
            }),
            contentType: 'application/json'
          })
          return second
        }
      })
    } finally {
      await session.dispose(current?.app)
    }
  },
  workbenchPage: async ({ shell }, provideFixture) => provideFixture(shell.first.page)
})
const open = '重启后从项目墙进入乙的工作区，再点任务'
const review = '在乙的任务中切换到评审'
test(
  'M070-02 · 保留甲的 GitHub 搜索并重启，乙仍打开 CodeHub 议题和评审',
  notes(
    'M070',
    { 'restore/restart': [open, review] },
    '先保存甲的搜索并打开乙，退出重启后重新从项目墙进入乙。',
    '临时 Git 仓，默认来源 GitHub，同一隔离配置启动两次。',
    '核对进程退出、持久搜索和重启后的新请求。主进程提供离线响应，未验真实账号。',
    true
  ),
  async ({ shell, projects }, info) => {
    const first = shell.first
    const { repoIds } = await projectLinks(first.page, projects)
    const screen = (page: Launch['page']) => {
      const filters = page.locator('[data-contextual-tour-target="tasks-search-presets"]')
      const tasks = page.locator('[data-contextual-tour-target="sidebar-tasks"]')
      const query = filters.locator('[data-github-items-search-input]')
      const saved = () =>
        page.evaluate(async () => (await window.api.ui.get()).taskResumeState?.githubItemsQuery)
      const title = (kind: string, n: number) =>
        page.getByRole('heading', { name: `needle CodeHub B ${kind} ${n}`, exact: true })
      async function enter() {
        const card = page.locator(`[data-workbench-project-id="${repoIds.B}"]`)
        if (!(await card.isVisible())) {
          await page.getByRole('button', { name: '项目墙', exact: true }).click()
        }
        await expect(card.locator('button.pcard-name')).toHaveText('project-B')
        await card.locator('button.pcard-name').click()
        await expect(card).toBeHidden()
        await expect
          .poll(() => page.evaluate(() => window.__store!.getState().activeRepoId))
          .toBe(repoIds.B)
        await expect.poll(saved).toMatch(/\bneedle\b/)
        await tasks.click()
      }
      return { filters, tasks, query, saved, title, enter }
    }
    const before = screen(first.page)
    const source = await taskSources(first.app, repoIds)
    try {
      await before.tasks.click()
      await before.filters.getByRole('button', { name: /^(议题|Issues)$/ }).click()
      await before.query.fill('is:issue is:open needle')
      await before.query.press('Enter')
      await expect(
        first.page.getByRole('heading', { name: 'needle GitHub A 0', exact: true })
      ).toBeVisible()
      await expect.poll(before.saved).toMatch(/\bneedle\b/)
      await before.enter()
      await expect(before.title('Issue', 0)).toBeVisible()
      await first.page.getByRole('button', { name: '项目墙', exact: true }).click()
      await expect(first.page.locator(`[data-workbench-project-id="${repoIds.B}"]`)).toBeVisible()
    } finally {
      await finishTaskSources(source, info)
    }
    const { page, app } = await shell.restart()
    const service = await taskSources(app, repoIds)
    const ui = screen(page)
    const proof = await evidence(page, info)
    async function read(kind: 'Issue' | 'MR', revision: number) {
      const heading = ui.title(kind, revision)
      await expect(heading).toBeVisible()
      await expect(ui.title('Issue', 0)).toHaveCount(0)
      await expect(ui.filters.getByRole('combobox', { name: /^(项目|Projects)$/ })).toContainText(
        'project-B'
      )
      await expect(ui.filters.getByPlaceholder(/搜索 codehub|Search CodeHub/i)).toHaveValue('')
      await expect(ui.query).toHaveCount(0)
      await expect(page.getByRole('heading', { name: /needle GitHub A/ })).toHaveCount(0)
      expect(await ui.saved()).toMatch(/\bneedle\b/)
      expect(
        await page.evaluate(async () => (await window.api.settings.get()).defaultTaskSource)
      ).toBe('github')
      const requests = (await service.jsonValue()).codehub.filter(
        (row) => row.revision === revision
      )
      expect(requests.length).toBeGreaterThan(0)
      for (const row of requests) {
        expect(row).toEqual({ revision, kind: kind.toLowerCase(), search: '', labels: [] })
      }
      return `GitHub 搜索仍保存，乙未带搜索词，显示 ${await heading.innerText()}`
    }
    try {
      await proof.check(
        open,
        '乙显示新进程读取的 CodeHub 议题，未带入甲的搜索。',
        ui.title('Issue', 1),
        async () => {
          await service.evaluate((s) => {
            s.revision = 1
          })
          await ui.enter()
          return read('Issue', 1)
        },
        ['M070/restore/restart']
      )
      await proof.check(
        review,
        '显示乙的最新合并请求，原议题退出列表。',
        ui.title('MR', 2),
        async () => {
          await service.evaluate((s) => {
            s.revision = 2
          })
          await ui.filters.getByRole('button', { name: /^PRs?$/ }).click()
          const result = await read('MR', 2)
          await expect(ui.title('Issue', 1)).toHaveCount(0)
          return result
        },
        ['M070/restore/restart']
      )
    } finally {
      await proof.close()
      await finishTaskSources(service, info)
    }
  }
)
