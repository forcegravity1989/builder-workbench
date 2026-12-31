import { relative } from 'node:path'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { evidence } from '../../support/evidence'
import { projectLinks } from '../../support/project-links'
import { taskTest, taskSources, finishTaskSources } from '../../support/task-sources'
import { pointNotes } from '../../support/point-notes'
import { notes } from '../../support/version-projects'
import type { Page } from '@playwright/test'

const test = taskTest()

async function register(page: Page, projects: { A: string; B: string }) {
  const { repoIds } = await projectLinks(page, projects)
  const repos = await page.evaluate(() => window.api.repos.list())
  for (const key of ['A', 'B'] as const) {
    const repo = repos.find((item) => item.id === repoIds[key])
    if (!repo || relative(projects[key], repo.path) !== '') {
      throw new Error(`隔离项目 ${key} 的登记路径不符`)
    }
  }
  return repoIds
}

test(
  'M068-01 · 任务设置只列 GitHub 和 CodeHub，从 CodeHub 卡片进入对应集成',
  {
    annotation: [
      ...pointNotes('M068', ['settings']),
      { type: '场景', description: '在设置的任务页查看可用来源，从 CodeHub 卡片打开集成。' },
      { type: '前提', description: '临时项目和隔离配置，使用本机替代命令，不读取个人账号。' },
      { type: '环境', description: '双项目' },
      { type: '范围', description: '核对来源及 CodeHub 跳转目标，不执行安装、登录或联网读取。' }
    ]
  },
  async ({ workbenchPage: page }, info) => {
    const proof = await evidence(page, info)
    const title = page.locator('p:visible').filter({ hasText: /^CodeHub$/ })
    const card = title.locator('../../..')
    try {
      await proof.check('查看任务来源', '只提供 GitHub 和 CodeHub。', card, async () => {
        await page.evaluate(() => {
          const state = window.__store!.getState()
          state.openSettingsPage()
          state.openSettingsTarget({ pane: 'tasks', repoId: null })
        })
        await expect(title).toBeVisible()
        await expect(page.locator('p:visible').filter({ hasText: /^GitHub$/ })).toBeVisible()
        await expect(
          page.locator('p:visible').filter({ hasText: /^(Linear|Jira|GitLab)$/i })
        ).toHaveCount(0)
        return 'GitHub 和 CodeHub 可见，未出现 Linear、Jira 或 GitLab。'
      })
      const destination = page.locator('#integrations-codehub')
      await proof.check(
        '点击 CodeHub 卡片的集成按钮',
        '打开集成设置并定位到 CodeHub 卡片。',
        destination,
        async () => {
          // The settings page consumes and clears navigation targets during rendering.
          const observed = await page.evaluateHandle(() => {
            const targets: string[] = []
            const stop = window.__store!.subscribe(({ settingsNavigationTarget: target }) => {
              if (target?.pane === 'integrations' && target.sectionId) {
                targets.push(target.sectionId)
              }
            })
            return { targets, stop }
          })
          try {
            await card.getByRole('button').click()
            await expect(destination).toBeInViewport()
            await expect(destination).toContainText('CodeHub')
            expect(await observed.evaluate(({ targets }) => targets)).toContain(
              'integrations-codehub'
            )
            return '集成设置已定位到 CodeHub。'
          } finally {
            await observed.evaluate(({ stop }) => stop())
            await observed.dispose()
          }
        }
      )
    } finally {
      await proof.close()
    }
  }
)

const setup = '两个临时 Git 仓有同号议题。A 用 GitHub，B 用 CodeHub。隔离主进程提供可控的任务响应。'

test(
  'M072-01 · 跨项目搜同号议题，一边失败仍能看另一边，GitHub 旧结果标明缓存',
  notes(
    'M072',
    {
      'mixed/issues': '混选后搜议题',
      'mixed/codehub': ['让 B 读取失败并刷新', '恢复 B 后再次刷新'],
      'mixed/github': '让 A 读取失败并刷新',
      'failure/stale': '让 A 读取失败并刷新'
    },
    '从任务页同时搜索两个项目，检查单边失败、恢复及刷新是否停止。',
    setup,
    '只验桌面列表与请求，未连接真实服务，未验首次读取失败和评审搜索。',
    true
  ),
  async ({ electronApp, workbenchPage: page, projects }, info) => {
    const service = await taskSources(electronApp, await register(page, projects))
    const proof = await evidence(page, info)
    const filters = page.locator('[data-contextual-tour-target="tasks-search-presets"]')
    const picker = filters.getByRole('combobox', { name: /^(项目|Projects)$/ })
    const refresh = filters.getByRole('button', {
      name: /^(刷新 GitHub 工作|Refresh GitHub work)$/
    })
    const error = page
      .getByRole('alert')
      .filter({ hasText: /project-B.*CodeHub.*fixture-timeout-B-2/s })
    const gh = (n: number) =>
      page.getByRole('heading', { name: `needle GitHub A ${n}`, exact: true })
    const ch = (n: number) =>
      page.getByRole('heading', { name: `needle CodeHub B Issue ${n}`, exact: true })
    async function observe(n: number) {
      await expect(gh(n)).toBeVisible()
      await expect(refresh).toBeEnabled()
      await expect(picker).toContainText(/所有项目|All projects/)
      await expect(filters.locator('[data-github-items-search-input]')).toHaveValue(/\bneedle\b/)
      const visible = page.locator('h3:visible').filter({ hasText: /^needle (GitHub A|CodeHub B)/ })
      await expect(visible).toHaveCount(n === 2 ? 1 : 2)
      const rows = page.locator('[role="button"]').filter({ has: visible })
      await expect(rows.filter({ has: gh(n) }).getByText('#31', { exact: true })).toBeVisible()
      if (n !== 2) {
        await expect(rows.filter({ has: ch(n) }).getByText('#31', { exact: true })).toBeVisible()
      }
      const after = await service.jsonValue()
      expect(after.wrong).toEqual([])
      const github = after.github.filter((call) => call.revision === n)
      const codehub = after.codehub.filter((call) => call.revision === n)
      expect(github.length).toBeGreaterThan(0)
      expect(codehub.length).toBeGreaterThan(0)
      for (const call of github) {
        expect(call.query).toMatch(/\bneedle\b/)
      }
      for (const call of codehub) {
        expect(call).toEqual({ revision: n, kind: 'issue', search: 'needle', labels: [] })
      }
      return `${await gh(n).innerText()}，本轮 GitHub ${github.length} 次、CodeHub ${
        codehub.length
      } 次，搜索词均为 needle`
    }
    try {
      await proof.check(
        '混选后搜议题',
        '可见两个来源的同号结果，两边都收到搜索词。',
        ch(1),
        async () => {
          await page.locator('[data-contextual-tour-target="sidebar-tasks"]').click()
          await expect(picker).toBeVisible()
          if (!/所有项目|All projects/.test(await picker.innerText())) {
            await picker.click()
            const options = page.getByRole('dialog').filter({ has: page.getByRole('combobox') })
            await options.getByRole('button', { name: /^(所有项目|All projects)$/ }).click()
            if ((await picker.getAttribute('aria-expanded')) === 'true') {
              await page.keyboard.press('Escape')
            }
          }
          await expect(picker).toContainText(/所有项目|All projects/)
          const search = filters.locator('[data-github-items-search-input]')
          await filters.getByRole('button', { name: /^(议题|Issues)$/ }).click()
          await expect(search).toHaveValue(/\bis:issue\b/)
          // Wait for both unfiltered rows before marking the first search. Initial loads cannot
          // supply either the titles or the request evidence for the three subsequent rounds.
          await expect(gh(0)).toBeVisible()
          await expect(ch(0)).toBeVisible()
          await expect(refresh).toBeEnabled()
          await service.evaluate((s) => {
            s.revision = 1
          })
          await search.fill('is:issue is:open needle')
          await search.press('Enter')
          await expect(ch(1)).toBeVisible()
          return `${await observe(1)}，${await ch(1).innerText()}`
        },
        ['M072/mixed/issues']
      )
      await proof.check(
        '让 B 读取失败并刷新',
        'GitHub 显示最新议题，CodeHub 单独显示来源与错误。',
        error,
        async () => {
          await service.evaluate((s) => {
            s.offline = true
            s.revision = 2
          })
          await refresh.click()
          await expect(error).toBeVisible()
          await expect(ch(1)).toHaveCount(0)
          return `${await observe(2)}，${await error.innerText()}`
        },
        ['M072/mixed/codehub']
      )
      await proof.check(
        '恢复 B 后再次刷新',
        '两项均为第三版，错误消失。刷新结束后两秒内没有重复请求。',
        ch(3),
        async () => {
          await service.evaluate((s) => {
            s.offline = false
            s.revision = 3
          })
          await refresh.click()
          await expect(ch(3)).toBeVisible()
          await expect(error).toHaveCount(0)
          await expect(gh(2)).toHaveCount(0)
          const actual = await observe(3)
          const before = await service.jsonValue()
          // Negative observation window after both fresh titles and the idle button are visible.
          await new Promise<void>((resolve) => setTimeout(resolve, 2000))
          expect(await service.jsonValue()).toEqual(before)
          await expect(refresh).toBeEnabled()
          await expect(gh(3)).toBeVisible()
          return `${actual}，${await ch(3).innerText()}，两秒新增列表请求 0 次`
        },
        ['M072/mixed/codehub']
      )
      const warning = page.getByRole('alert').filter({ hasText: 'project-A' })
      await proof.check(
        '让 A 读取失败并刷新',
        'B 更新到第四版，A 保留第三版并标明缓存，提示连接失败和排查建议，详情不暴露命令参数。',
        warning,
        async () => {
          await service.evaluate((s) => {
            s.githubOffline = true
            s.revision = 4
          })
          await refresh.click()
          await expect(ch(4)).toBeVisible()
          await expect(ch(3)).toHaveCount(0)
          await expect(refresh).toBeEnabled()
          await expect(gh(3)).toBeVisible()
          await expect(warning).toContainText(/无法连接 GitHub|Cannot reach GitHub/)
          await expect(warning).toContainText(/检查网络和代理|Check your network and proxy/)
          await expect(warning).toContainText(/正在显示缓存数据|Showing cached data/)
          await warning.locator('summary').click()
          const detail = warning.locator('pre')
          await expect(detail).toBeVisible()
          await expect(detail).toContainText('ETIMEDOUT fixture-A')
          await expect(warning).not.toContainText('fixture-hidden-argument')
          const calls = await service.jsonValue()
          expect(
            calls.github.some((call) => call.revision === 4 && /\bneedle\b/.test(call.query))
          ).toBe(true)
          expect(calls.codehub).toContainEqual({
            revision: 4,
            kind: 'issue',
            search: 'needle',
            labels: []
          })
          return [await gh(3).innerText(), await ch(4).innerText(), await warning.innerText()].join(
            '，'
          )
        },
        ['M072/mixed/github', 'M072/failure/stale']
      )
    } finally {
      await proof.close()
      await finishTaskSources(service, info)
    }
  }
)

test(
  'M070-01 · 记住 GitHub 搜索后，从项目墙两次进入 B 的工作区查看 CodeHub 议题和评审',
  notes(
    'M070',
    { 'restore/back': ['重进 B 查议题', '切换到 B 的评审'] },
    '先在 A 保留 GitHub 搜索，再两次从墙卡项目名进入 B 的普通工作区，通过侧栏打开任务。',
    `${setup}默认任务来源为 GitHub，两个项目均没有版本材料。`,
    '只验普通工作区入口的来源恢复。未验重启、真实登录、版本筛选与远程主机。',
    true,
    { M068: { 'scope/project': '从项目墙进入 B 的工作区再打开任务' } }
  ),
  async ({ electronApp, workbenchPage: page, projects }, info) => {
    const ids = await register(page, projects)
    const service = await taskSources(electronApp, ids)
    const proof = await evidence(page, info)
    const filters = page.locator('[data-contextual-tour-target="tasks-search-presets"]')
    const picker = filters.getByRole('combobox', { name: /^(项目|Projects)$/ })
    const tasks = page.locator('[data-contextual-tour-target="sidebar-tasks"]')
    const githubSearch = filters.locator('[data-github-items-search-input]')
    const savedQuery = () =>
      page.evaluate(async () => (await window.api.ui.get()).taskResumeState?.githubItemsQuery)
    const enterB = async (revision: number) => {
      await page.getByRole('button', { name: '项目墙', exact: true }).click()
      const card = page.locator(`[data-workbench-project-id="${ids.B}"]`)
      const name = card.locator('button.pcard-name')
      await expect(name).toHaveText('project-B')
      await name.click()
      await expect(card).toBeHidden()
      await expect
        .poll(() => page.evaluate(() => window.__store!.getState().activeRepoId))
        .toBe(ids.B)
      await expect(filters).toBeHidden()
      await expect.poll(savedQuery).toMatch(/\bneedle\b/)
      await service.evaluate((s, n) => {
        s.revision = n
      }, revision)
      await tasks.click()
    }
    const title = (kind: string, n: number) =>
      page.getByRole('heading', { name: `needle CodeHub B ${kind} ${n}`, exact: true })
    const read = async (kind: 'Issue' | 'MR', n: number) => {
      await expect(title(kind, n)).toBeVisible()
      await expect(picker).toContainText('project-B')
      await expect(picker).not.toContainText('project-A')
      await expect(githubSearch).toHaveCount(0)
      await expect(page.getByRole('heading', { name: /needle GitHub A/ })).toHaveCount(0)
      await expect(filters.getByPlaceholder(/搜索 codehub|Search CodeHub/i)).toHaveValue('')
      const entry = await page.evaluate(() => {
        const { taskPageData: data, settings, taskResumeState } = window.__store!.getState()
        return {
          repo: data.preselectedRepoId,
          explicitSource: data.taskSource ?? null,
          scoped: !!data.workbenchTaskScope,
          detail: !!data.openCodeHubTask,
          savedSource: settings?.defaultTaskSource,
          savedSearch: taskResumeState?.githubItemsQuery
        }
      })
      expect(entry).toEqual({
        repo: ids.B,
        explicitSource: null,
        scoped: false,
        detail: false,
        savedSource: 'github',
        savedSearch: expect.stringMatching(/\bneedle\b/)
      })
      const calls = await service.jsonValue()
      expect(calls.wrong).toEqual([])
      const current = calls.codehub.filter((call) => call.revision === n)
      expect(current.length).toBeGreaterThan(0)
      for (const call of current) {
        expect(call).toEqual({ revision: n, kind: kind.toLowerCase(), search: '', labels: [] })
      }
      return [
        await picker.innerText(),
        await title(kind, n).innerText(),
        `无版本范围，原 GitHub 搜索为 ${entry.savedSearch}`
      ].join('，')
    }
    const gh = page.getByRole('heading', { name: 'needle GitHub A 0', exact: true })
    try {
      await proof.check(
        '在 A 搜索 GitHub 议题',
        'A 有议题结果，GitHub 查询已保存。',
        gh,
        async () => {
          await tasks.click()
          await expect(picker).toContainText('project-A')
          await filters.getByRole('button', { name: /^(议题|Issues)$/ }).click()
          await githubSearch.fill('is:issue is:open needle')
          await githubSearch.press('Enter')
          await expect(gh).toBeVisible()
          await expect.poll(savedQuery).toMatch(/\bneedle\b/)
          await expect
            .poll(() => service.evaluate((s) => s.github.at(-1)?.query))
            .toMatch(/\bneedle\b/)
          expect(
            await page.evaluate(async () => (await window.api.settings.get()).defaultTaskSource)
          ).toBe('github')
          return `${await gh.innerText()}，GitHub 已记住 ${await savedQuery()}`
        }
      )
      await proof.check(
        '从项目墙进入 B 的工作区再打开任务',
        'B 普通任务页显示 CodeHub 议题，未带入 A 的搜索。',
        title('Issue', 1),
        async () => {
          await enterB(1)
          return read('Issue', 1)
        },
        ['M068/scope/project']
      )
      await proof.check(
        '重进 B 查议题',
        '重进仍为 B 的 CodeHub 议题，显示新结果，无版本限制。',
        title('Issue', 2),
        async () => {
          await enterB(2)
          const actual = await read('Issue', 2)
          await expect(title('Issue', 1)).toHaveCount(0)
          return actual
        },
        ['M070/restore/back']
      )
      await proof.check(
        '切换到 B 的评审',
        '项目仍是 B，列表显示合并请求，原议题退出列表。',
        title('MR', 3),
        async () => {
          await service.evaluate((s) => {
            s.revision = 3
          })
          await filters.getByRole('button', { name: /^PRs?$/ }).click()
          const actual = await read('MR', 3)
          await expect(title('Issue', 2)).toHaveCount(0)
          return actual
        },
        ['M070/restore/back']
      )
    } finally {
      await proof.close()
      await finishTaskSources(service, info)
    }
  }
)
