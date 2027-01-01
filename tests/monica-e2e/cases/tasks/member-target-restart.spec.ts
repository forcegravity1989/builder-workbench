import { once } from 'node:events'
import path from 'node:path'
import type { Page } from '@playwright/test'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { workbenchFrameFlags } from '../../../e2e/app-fixtures/workbench-launch-args'
import { createRestartSession } from '../../../e2e/desktop/electron-fixtures/orca-restart'
import { attachGitRepo } from '../../../e2e/golden-journeys/multi-window/multi-window-golden-steps'
import { evidence, observePage } from '../../support/evidence'
import { memberVersionTest, memberVersion } from '../../support/task-version-members'
import { blankTerminal, renameIssue } from '../../support/task-workspace'
import { expand, git, notes, release, trees } from '../../support/version-projects'

type Launch = Awaited<ReturnType<ReturnType<typeof createRestartSession>['launch']>>
const owner = 'monica-fixture'
const beta = 'member-beta'
const version = 'v8.3'
const projectCycleId = 'members-v8-3'
const ship = { number: 31, goalId: 'ship', title: '【v8.3|ship】交付清单' }
const review = { number: 32, goalId: 'review', title: '【v8.3|review】复核清单' }
const url = (number: number) => `https://github.com/${owner}/${beta}/issues/${number}`

// Reuse withRestart's underlying session for two restarts, retaining the task fixture's
// Git/CLI environment and Chromium network restrictions on every launch.
const test = memberVersionTest.extend<{ shell: { first: Launch; restart: () => Promise<Launch> } }>(
  {
    shell: async ({ seededRepoPath, launchEnv, workbenchAppExtraArgs }, provide, info) => {
      info.setTimeout(360000)
      expect(launchEnv.GIT_ALLOW_PROTOCOL).toBe('file')
      expect(workbenchAppExtraArgs).toContain(
        '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost'
      )
      const env: Record<string, string> = {}
      for (const [key, value] of Object.entries(launchEnv)) {
        if (value !== undefined) {
          env[key] = value
        }
      }
      const session = createRestartSession(info, {
        ...env,
        WORKBENCH_SHELL: '1',
        VITE_WORKBENCH_SHELL: '1',
        ORCA_PRODUCT_NAME: 'Workbench',
        ORCA_BACKGROUND_LAUNCH: '1'
      })
      let current: Launch | undefined
      const launch = async () => {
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
        const repo = await attachGitRepo(first.page, seededRepoPath, 1)
        await first.page.evaluate(
          (id) => window.__store!.getState().setActiveWorktree(id),
          repo.primaryWorktreeId
        )
        await expect
          .poll(() => first.page.evaluate(() => window.__store!.getState().activeRepoId))
          .toBe(repo.repoId)
        await provide({
          first,
          restart: async () => {
            if (!current) {
              throw new Error('缺少待重启的桌面')
            }
            const proc = current.app.process()
            expect([proc.exitCode, proc.signalCode]).toEqual([null, null])
            const exited = once(proc, 'exit')
            await session.close(current.app)
            current = undefined
            await exited
            expect([proc.exitCode, proc.signalCode, proc.killed]).toEqual([0, null, false])
            const next = await launch()
            expect(next.app.process().pid).not.toBe(proc.pid)
            await info.attach('正常退出并复用隔离配置', {
              body: JSON.stringify({
                before: proc.pid,
                exit: proc.exitCode,
                after: next.app.process().pid
              }),
              contentType: 'application/json'
            })
            return next
          }
        })
      } finally {
        await session.dispose(current?.app)
      }
    },
    workbenchPage: async ({ shell }, provide) => provide(shell.first.page)
  }
)

// The same published cycle acquires one more goal. Supply only provider reads;
// the application must recover its own repositories, workspace links and bindings.
async function catalog(app: Launch['app'], repoId: string, alphaId: string, alphaOffline: boolean) {
  await app.evaluate(
    (
      { ipcMain },
      { owner, beta, version, projectCycleId, ship, review, repoId, alphaId, alphaOffline }
    ) => {
      const alpha = 'member-alpha'
      const plan = JSON.stringify({
        schema_version: 3,
        version,
        cycleId: projectCycleId,
        summary: { progress: '', risks: '' },
        goals: [ship, review].map(({ goalId }, index) => ({
          goalId,
          title: index ? '复核' : '交付',
          owner: 'Monica',
          deliverable: '清单',
          acceptance: '可下载',
          metricTargets: []
        })),
        tasks: []
      })
      const rows = (repo: string) => {
        if (repo !== beta && repo !== alpha) {
          return []
        }
        return (repo === beta ? [ship, review] : [{ ...ship, title: '【v8.3|ship】交付说明' }]).map(
          ({ number, title }) => ({
            id: `issue-${number}`,
            number,
            title,
            type: 'issue',
            state: 'open',
            labels: [`bw:plan:${version}`],
            url: `https://github.com/${owner}/${repo}/issues/${number}`,
            author: null,
            updatedAt: new Date().toISOString()
          })
        )
      }
      const bind = <T>(name: string, respond: (args: T) => unknown) => {
        ipcMain.removeHandler(name)
        ipcMain.handle(name, (_event, args: T) => respond(args))
      }
      bind(
        'teamCollaboration:projectMaterial',
        ({ action, anchorId }: { action: string; anchorId: string }) =>
          ['peek', 'read'].includes(action)
            ? {
                repo: { id: `bw-material-${anchorId}` },
                head: '2'.repeat(40),
                files: { [`.bw/planning/${version}/data.json`]: plan }
              }
            : null
      )
      bind(
        'teamCollaboration:projectIssues',
        ({ repositories, version: v }: { repositories: string[]; version: string }) => {
          if (v !== version || !Array.isArray(repositories)) {
            throw new Error('版本范围错误')
          }
          return repositories.map((repository) => {
            const repo = [alpha, beta].find((name) => repository === `github.com/${owner}/${name}`)
            if (!repo) {
              throw new Error('意外的任务仓')
            }
            // A partial task list uses SharedProjectTasks. Its start action offers
            // binding an unbound checkout. The single-provider native list does not.
            if (alphaOffline && repo === alpha) {
              return { repository, error: '甲仓任务暂不可读' }
            }
            return { repository, readAt: new Date().toISOString(), issues: rows(repo) }
          })
        }
      )
      type Source = { repoId?: string; repo?: string; owner?: string; number?: number }
      const name = (args: Source) =>
        args.repoId === repoId ? beta : args.repoId === alphaId ? alpha : undefined
      const slug = (args: Source) =>
        name(args) ? { host: 'github.com', owner, repo: name(args) } : null
      bind('preflight:check', () => ({
        git: { installed: true },
        gh: { installed: true, authenticated: true },
        glab: { installed: false, authenticated: false }
      }))
      bind('gh:viewer', () => null)
      bind('gh:repoViewer', () => null)
      bind('gh:repoSlug', slug)
      bind('gh:repoUpstream', () => null)
      bind('gh:listWorkItems', (args: Source) => {
        const repo = slug(args)
        return {
          items: rows(repo?.repo ?? ''),
          sources: { issues: repo, prs: repo, originCandidate: repo, upstreamCandidate: null }
        }
      })
      bind(
        'gh:workItemsBatch',
        ({ owner: o, repo, numbers }: { owner: string; repo: string; numbers: number[] }) => ({
          items: o === owner ? rows(repo).filter((item) => numbers.includes(item.number)) : []
        })
      )
      for (const key of ['gh:workItem', 'gh:workItemByOwnerRepo']) {
        bind(key, (args: Source) => {
          const repo = name(args) ?? args.repo
          if (!repo || (args.owner && args.owner !== owner) || (args.repo && args.repo !== repo)) {
            return null
          }
          return rows(repo).find((item) => item.number === args.number) ?? null
        })
      }
    },
    { owner, beta, version, projectCycleId, ship, review, repoId, alphaId, alphaOffline }
  )
}

const registered = (page: Page, repoId: string) =>
  page.evaluate(
    async (repoId) => (await window.api.worktrees.listDetected({ repoId })).worktrees,
    repoId
  )
type Saved = { id: string; instanceId: string; path: string }
async function confirm(page: Page, repoId: string, issue: typeof ship, saved?: Saved) {
  const expected = {
    schema: 1,
    version,
    workflow: 'issue',
    projectCycleId,
    goalId: issue.goalId,
    taskSource: {
      repoId,
      provider: 'github',
      hostId: 'local',
      providerIdentity: { provider: 'github', owner, repo: beta }
    }
  }
  const find = async () =>
    (await registered(page, repoId)).filter((t) => t.linkedWorkItem?.number === issue.number)
  await expect.poll(find, { timeout: 30000 }).toMatchObject([
    {
      ...saved,
      repoId,
      isMainWorktree: false,
      linkedWorkItem: {
        repoId,
        type: 'issue',
        provider: 'github',
        number: issue.number,
        url: url(issue.number)
      },
      workbenchVersionBinding: expected
    }
  ])
  const [{ id, path: dir, instanceId }] = await find()
  if (!instanceId) {
    throw new Error('缺少工作树实例标识')
  }
  const read = await page.evaluate(
    async (params) => window.api.runtime.call({ method: 'workbench.versionBinding.read', params }),
    { repoId, worktreeId: id, hostId: 'local', instanceId }
  )
  expect(read).toMatchObject({ ok: true, result: { ok: true, value: expected } })
  expect(git(dir, 'remote', 'get-url', 'origin')).toBe(`https://github.com/${owner}/${beta}.git`)
  return { id, instanceId, path: dir }
}

const create = '从交付议题添加业务仓并确认新建'
const reopen = '重启后从交付目标进入第一棵工作树'
const attach = '从复核议题选择同仓已关联工作树并核对预选绑定'
const verify = '保存绑定再重启，从复核目标进入原树并复查第一条绑定'
test(
  'M224-03 · 目标开工新建与已有业务仓工作树补绑分别重启，保留不同目标',
  notes(
    'M224',
    { 'start/create': [create, reopen], 'start/existing': [attach, verify] },
    '父项目中的乙仓首次按交付目标新建，第二个目标沿用乙仓已关联的本地工作树。',
    '本机三次启动共用临时配置。第二次模拟甲仓任务不可读，从项目版本任务页为乙仓补绑，第三次恢复两仓读取。Git 仅允许文件传输。',
    '从任务列表新建，从项目版本任务页补绑。核对本机 Git、工作树、运行时绑定和版本目录。未验证普通任务列表补绑、外部服务或模型。',
    true
  ),
  async ({ shell, projects }, info) => {
    const { page, app } = shell.first
    const ui = await memberVersion(page, app, projects)
    const [alpha, dir] = ui.paths
    const base = path.join(path.dirname(projects.A), 'managed-beta')
    const proof = await evidence(page, info)
    let repoId = ''
    let first!: Saved
    const alphaId = await ui.probe.evaluate((s) =>
      Object.keys(s.byId).find((id) => s.byId[id] === 'member-alpha')
    )
    if (!alphaId) {
      throw new Error('缺少甲仓成员标识')
    }
    try {
      await ui.enter()
      await ui.narrow()
      await ui.start()
      await ui.admit()
      repoId = (await ui.read()).find((r) => path.relative(r.path, dir) === '')!.id
      await ui.probe.evaluate((s, id) => {
        s.byId[id] = 'member-beta'
      }, repoId)
      await page.evaluate(
        async ({ repoId, base }) => {
          const state = window.__store!.getState()
          await state.updateRepo(repoId, {
            externalWorktreeVisibility: 'show',
            worktreeBasePath: base
          })
          await state.updateSettingsOrThrow({ workbenchShowVersionDirectory: true })
          state.markContextualToursSeen([
            'workbench-versions',
            'workbench-wall',
            'workbench-overview'
          ])
        },
        { repoId, base }
      )
      expect(
        await page.evaluate(
          (repoId) => window.api.hooks.readIssueCommand({ repoId, hostId: 'local' }),
          repoId
        )
      ).toMatchObject({ source: 'none', effectiveContent: null })
      await blankTerminal(page, ui.dialog)
      await renameIssue(ui.dialog, 'delivery-31')
      await proof.check(
        create,
        '乙仓仅新增一棵关联 #31 的交付工作树，进入该树，甲仓不变。',
        page.locator('[data-worktree-sidebar]'),
        async () => {
          await ui.dialog.getByRole('button', { name: /^(创建工作树|Create worktree)$/i }).click()
          await expect(ui.dialog).toBeHidden({ timeout: 30000 })
          first = await confirm(page, repoId, ship)
          await expect
            .poll(() => page.evaluate(() => window.__store!.getState().activeWorktreeId))
            .toBe(first.id)
          const added = trees(dir).filter((t) => !ui.before[1].some((old) => old.dir === t.dir))
          expect(added).toHaveLength(1)
          expect(path.relative(first.path, added[0].dir)).toBe('')
          expect(trees(alpha)).toEqual(ui.before[0])
          return `乙仓 #31 新增一棵检出，版本 ${version}，目标 ship，已进入新工作树。`
        },
        ['M224/start/create']
      )
    } finally {
      await proof.close()
      await ui.close(info)
    }
    if (!first) {
      throw new Error('未创建交付工作区')
    }
    const created = trees(dir)
    const reviewAction = (p: Page) =>
      p.getByRole('button', {
        name: `开工或打开 github.com/${owner}/${beta} #32`,
        exact: true
      })
    const open = async (alphaOffline: boolean) => {
      const next = await shell.restart()
      await catalog(next.app, repoId, alphaId, alphaOffline)
      const p = next.page
      const repos = await p.evaluate(async (repoId) => {
        const s = window.__store!.getState()
        await s.fetchRepos({ runtimeEnvironmentId: null })
        await s.fetchWorktrees(repoId)
        s.setFilterRepoIds([])
        return window.api.repos.list()
      }, repoId)
      expect(repos.filter((r) => path.relative(r.path, dir) === '').map((r) => r.id)).toEqual([
        repoId
      ])
      expect(repos.some((r) => path.relative(r.path, alpha) === '')).toBe(false)
      if (!(await p.locator('[data-screen="wall"]').isVisible())) {
        await p.getByRole('button', { name: '项目墙', exact: true }).click()
      }
      await p.getByRole('button', { name: '刷新项目目录和墙卡信息', exact: true }).click()
      const card = p.locator('.pcard').filter({ has: p.getByText('Business', { exact: true }) })
      await card.getByRole('button', { name: /^任务/ }).click()
      await expect(
        alphaOffline ? reviewAction(p) : p.getByRole('heading', { name: review.title, exact: true })
      ).toBeVisible({
        timeout: 30000
      })
      await p.evaluate((repoId) => {
        const s = window.__store!.getState()
        const main = s.worktreesByRepo[repoId].find((t) => t.isMainWorktree)!
        s.setActiveView('terminal')
        s.setActiveWorktree(main.id)
      }, repoId)
      const section = p.locator(
        '[data-sidebar-content-shell]:visible [data-workbench-version-section]'
      )
      await expand(section.locator(':scope > [role=button][aria-expanded]'))
      const project = section
        .getByText('Business', { exact: true })
        .locator('xpath=ancestor::div[.//*[contains(@class,"wb-version-group")]][1]')
      const { group, title } = release(project, version)
      await expand(title)
      const row = (tree: Saved) => group.locator(`[role=option][data-worktree-id="${tree.id}"]`)
      const visit = async (issue: typeof ship, tree: Saved) => {
        await confirm(p, repoId, issue, tree)
        const ordinal = issue.goalId === 'ship' ? 'G1' : 'G2'
        await expand(
          group.getByRole('button', {
            name: `${version} ${ordinal} 目标目录展开或收起`,
            exact: true
          })
        )
        await expect(row(tree)).toHaveAttribute(
          'data-worktree-section-key',
          `version:${version}:goal:${issue.goalId}`
        )
        const active = () => p.evaluate(() => window.__store!.getState().activeWorktreeId)
        await expect.poll(active).not.toBe(tree.id)
        await row(tree).click()
        await expect.poll(active).toBe(tree.id)
        expect(trees(alpha)).toEqual(ui.before[0])
      }
      return { p, group, row, visit }
    }

    const second = await open(true)
    const { p, group } = second
    const after = await evidence(p, info)
    const branch = 'review-existing'
    const existingPath = path.join(base, branch)
    const binding = p.getByRole('dialog', { name: '绑定版本', exact: true })
    let existing!: Saved
    let beforeBind!: ReturnType<typeof trees>
    try {
      await after.check(
        reopen,
        '重启后从交付目标进入原实例，仍关联乙仓 #31，Git 检出不变。',
        second.row(first),
        async () => {
          await second.visit(ship, first)
          expect(trees(dir)).toEqual(created)
          return '已从 G1 进入乙仓 #31 原实例，版本、周期、目标与 Git 检出一致。'
        },
        ['M224/start/create']
      )

      // Seed only an unbound native issue link on a real second checkout of beta.
      git(dir, 'worktree', 'add', '-b', branch, existingPath, 'main')
      beforeBind = trees(dir)
      expect(beforeBind).toHaveLength(created.length + 1)
      await p.evaluate(async (repoId) => window.__store!.getState().fetchWorktrees(repoId), repoId)
      const tree = (await registered(p, repoId)).find(
        (t) => path.relative(t.path, existingPath) === ''
      )
      if (!tree || tree.isMainWorktree) {
        throw new Error('未发现复核工作树')
      }
      const link = {
        repoId,
        type: 'issue' as const,
        provider: 'github' as const,
        number: review.number,
        url: url(review.number),
        title: review.title
      }
      await p.evaluate(
        async ({ id, link }) => {
          const state = window.__store!.getState()
          const saved = await state.updateWorktreeMeta(
            id,
            { linkedWorkItem: link },
            { executionHostId: 'local' }
          )
          if (!saved.ok) {
            throw new Error(saved.error)
          }
          await state.fetchWorktrees(link.repoId)
        },
        { id: tree.id, link }
      )
      const unbound = (await registered(p, repoId)).find((t) => t.id === tree.id)
      if (!unbound?.instanceId) {
        throw new Error('缺少已有工作树的实例标识')
      }
      expect(unbound.linkedWorkItem).toMatchObject(link)
      expect(unbound.workbenchVersionBinding).toBeFalsy()
      existing = { id: tree.id, instanceId: unbound.instanceId, path: tree.path }
      await after.check(
        attach,
        '乙仓 #32 提供原有复核工作树，绑定窗口预选当前版本与复核目标。',
        binding,
        async () => {
          await group.getByTitle('复核 · 在同一任务屏筛选 G2', { exact: true }).click()
          await reviewAction(p).click()
          const chooser = p.getByRole('dialog', { name: '选择要打开的工作区' })
          await expect(chooser).toContainText('选择已有工作区并确认绑定 · #32')
          await chooser.getByRole('button').filter({ hasText: branch }).click()
          await expect(binding.locator('#wb-bind-version')).toHaveText(version)
          await expect(binding.locator('#wb-bind-goal')).toHaveText('G2 · 复核')
          await expect(binding).toContainText('#32')
          return '已选已有的 review-existing 工作树，确认框显示 #32、v8.3、G2 复核。'
        },
        ['M224/start/existing']
      )
      await binding.getByRole('button', { name: '保存绑定' }).click()
      await expect(binding).toBeHidden({ timeout: 30000 })
      await confirm(p, repoId, review, existing)
      await confirm(p, repoId, ship, first)
      expect(trees(dir)).toEqual(beforeBind)
    } finally {
      await after.close()
    }
    const third = await open(false)
    const last = await evidence(third.p, info)
    try {
      await last.check(
        verify,
        '重启后交付与复核目标分别打开原实例，乙仓未新增检出，甲仓不变。',
        third.row(existing),
        async () => {
          await third.visit(ship, first)
          await third.visit(review, existing)
          expect(trees(dir)).toEqual(beforeBind)
          return '已从 G1、G2 分别进入乙仓 #31、#32 原实例，均为 v8.3，目标和 Git 检出未串。'
        },
        ['M224/start/existing']
      )
    } finally {
      await last.close()
    }
  }
)
