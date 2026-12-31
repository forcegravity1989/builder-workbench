import { mkdirSync } from 'node:fs'
import path from 'node:path'
import type { Page } from '@playwright/test'
import type { ElectronApplication } from '@stablyai/playwright-test'
import { expect } from '../../e2e/app-fixtures/workbench-app'
import { projectLinks } from './project-links'
import { taskSources, taskTest, finishTaskSources } from './task-sources'
import { git, trees } from './version-projects'
import { worktreeComposer } from './task-workspace'

const version = 'v8.3'
const cycle = 'members-v8-3'
const folder = 'Checkout'
const names = ['member-alpha', 'member-beta']
const owner = 'monica-fixture'
const a = '【v8.3|ship】交付说明'
const b = '【v8.3|ship】交付清单'
const entries = names.map((name, i) => ({
  repository: `github.com/${owner}/${name}`,
  title: i ? b : a,
  name,
  number: 31,
  url: `https://github.com/${owner}/${name}/issues/31`
}))

export const memberVersionTest = taskTest((root) => {
  const parent = path.join(root, folder)
  mkdirSync(parent)
  for (const { name, repository } of entries) {
    const dir = path.join(parent, name)
    git(parent, 'init', '--initial-branch=main', dir)
    git(dir, 'commit', '--allow-empty', '-m', 'test member')
    git(dir, 'remote', 'add', 'origin', `https://${repository}.git`)
  }
})

export async function memberVersion(
  page: Page,
  app: ElectronApplication,
  projects: { A: string; B: string },
  offlineDir?: string
) {
  const parentPath = path.join(path.dirname(projects.A), folder)
  const paths = names.map((name) => path.join(parentPath, name))
  const { repoIds } = await projectLinks(page, projects)
  const source = await taskSources(app, repoIds)
  const plan = JSON.stringify({
    schema_version: 3,
    version,
    cycleId: cycle,
    summary: { progress: '', risks: '' },
    goals: [
      {
        goalId: 'ship',
        title: '交付',
        owner: 'Monica',
        deliverable: '清单',
        acceptance: '可下载',
        metricTargets: []
      }
    ],
    tasks: []
  })
  // Only the external catalog and provider reads are synthetic. Admission, Git identity,
  // scope transitions and the worktree composer must use the real local project.
  const probe = await app.evaluateHandle(
    ({ ipcMain }, { version, plan, entries, other, offlineDir }) => {
      const trace: {
        byId: Record<string, string>
        queries: string[]
        single: number
        details: string[]
        hold: boolean
        released: number
        resume: () => void
        wrong: string[]
      } = {
        byId: {},
        queries: [],
        single: 0,
        details: [],
        hold: false,
        released: 0,
        resume: () => {},
        wrong: []
      }
      const bind = <T>(key: string, handler: (args: T) => unknown) => {
        ipcMain.removeHandler(key)
        ipcMain.handle(key, (_event, args: T) => handler(args))
      }
      bind(
        'teamCollaboration:projectMaterial',
        ({ action, anchorId }: { action: string; anchorId: string }) => {
          if (action !== 'peek' && action !== 'read') {
            trace.wrong.push(action)
            return null
          }
          return {
            repo: { id: `bw-material-${anchorId}` },
            head: '1'.repeat(40),
            files: { [`.bw/planning/${version}/data.json`]: plan }
          }
        }
      )
      const label = `bw:plan:${version}`
      const issue = (entry: (typeof entries)[number]) => ({
        number: entry.number,
        title: entry.title,
        url: entry.url,
        state: 'open',
        labels: [label]
      })
      bind(
        'teamCollaboration:projectIssues',
        async ({
          repositories,
          version: query
        }: {
          repositories: string[] | 'all'
          version: string
        }) => {
          if (query !== version || repositories === 'all') {
            throw new Error('需要本机项目版本')
          }
          if (repositories.length === 1 && repositories[0] === entries[1].repository) {
            trace.single++
            if (trace.hold) {
              await new Promise<void>((resolve) => {
                trace.resume = resolve
              })
              trace.released++
            }
          }
          return repositories.map((repository) => {
            const entry = entries.find((e) => e.repository === repository)
            if (!entry) {
              throw new Error('未知版本仓库')
            }
            return { repository, readAt: new Date().toISOString(), issues: [issue(entry)] }
          })
        }
      )
      type Args = { repoId: string; query?: string; repoPath?: string }
      const find = ({ repoId, repoPath }: Args) => {
        const name = trace.byId[repoId] ?? repoPath?.replaceAll('\\', '/').split('/').pop()
        return entries.find((e) => e.name === name)
      }
      const identity = (args: Args) => ({
        host: 'github.com',
        owner: 'monica-fixture',
        repo: args.repoId === other ? 'project-A' : find(args)?.name
      })
      bind('gh:repoSlug', (args: Args) => identity(args))
      bind('gh:listWorkItems', (args: Args) => {
        if (trace.queries.length >= 40) {
          trace.wrong.push('重复请求')
          return new Promise<never>(() => {})
        }
        trace.queries.push(args.repoId)
        const entry = find(args)
        const repo = identity(args)
        if (!repo.repo) {
          trace.wrong.push(args.repoId)
          throw new Error('任务来源错误')
        }
        const row = entry
          ? issue(entry)
          : {
              number: 21,
              title: '独立项目对照',
              url: 'https://github.com/monica-fixture/project-A/issues/21',
              state: 'open',
              labels: []
            }
        return {
          items: [
            {
              ...row,
              id: `issue-${row.number}`,
              type: 'issue',
              author: null,
              updatedAt: new Date().toISOString()
            }
          ],
          sources: { issues: repo, prs: repo, originCandidate: repo, upstreamCandidate: null }
        }
      })
      for (const channel of ['gh:workItemDetails', 'gh:workItem']) {
        bind(channel, (args: Args & { number: number; type: string }) => {
          const e = find(args)
          if (
            !e ||
            args.number !== 31 ||
            args.type !== 'issue' ||
            trace.byId[args.repoId] !== e.name
          ) {
            trace.wrong.push(`${channel}:${args.repoId}`)
            return null
          }
          const item = {
            ...issue(e),
            type: 'issue',
            author: null,
            id: 'issue-31',
            updatedAt: new Date().toISOString()
          }
          if (channel === 'gh:workItem') {
            return item
          }
          trace.details.push(e.name)
          const body = offlineDir
            ? process
                .getBuiltinModule('node:fs')!
                .readFileSync(
                  process.getBuiltinModule('node:path')!.join(offlineDir, `${e.name}.txt`),
                  'utf8'
                )
            : `成员正文 ${e.name} #31`
          return { item, body, comments: [] }
        })
      }
      return trace
    },
    { version, plan, entries, other: repoIds.A, offlineDir }
  )
  const imported = await page.evaluate(
    (args) =>
      window.__store!.getState().importNestedRepos({
        ...args,
        groupName: 'Business',
        mode: 'project',
        runtimeEnvironmentId: null
      }),
    { parentPath, projectPaths: paths }
  )
  expect(imported).toMatchObject({ importedCount: 1, failedCount: 0 })
  const catalog = async () =>
    page.evaluate(async () => {
      await window.__store!.getState().fetchRepos({ runtimeEnvironmentId: null })
      const s = window.__store!.getState()
      const folder = s.repos.find((r) => r.kind === 'folder' && r.displayName === 'Business')
      const setup = s.projectHostSetups.find((row) => row.repoId === folder?.id)
      const project = s.projects.find((row) => row.id === setup?.projectId)
      return Object.fromEntries(
        (project?.members ?? [])
          .filter((m) => m.kind === 'git' && !m.repoId)
          .map((m) => [`member:${folder!.id}:${m.id}`, m.displayName])
      )
    })
  await expect.poll(async () => Object.values(await catalog()).sort()).toEqual(names)
  const ids = await catalog()
  await probe.evaluate((s, ids) => {
    s.byId = ids
  }, ids)
  const read = async () =>
    page.evaluate(async () =>
      (await window.api.repos.list())
        .map(({ id, path, displayName }) => ({ id, path, displayName }))
        .sort((l, r) => l.id.localeCompare(r.id))
    )
  const initial = await read()
  expect(initial.map((r) => r.displayName).sort()).toEqual(['Business', 'project-A', 'project-B'])
  const before = paths.map((dir) => trees(dir))
  const wall = page.getByRole('button', { name: '项目墙', exact: true })
  const global = page.locator('[data-contextual-tour-target="sidebar-tasks"]')
  const filters = page.locator('[data-contextual-tour-target="tasks-search-presets"]')
  const picker = filters.getByRole('combobox', { name: /^(项目|Projects)$/i })
  const menu = page.getByRole('dialog').filter({ has: page.getByRole('combobox') })
  const choice = (name: string) =>
    menu.getByRole('button').filter({ has: page.getByText(name, { exact: true }) })
  const alpha = page.getByRole('heading', { name: a, exact: true })
  const beta = page.getByRole('heading', { name: b, exact: true })
  const other = page.getByRole('heading', { name: '独立项目对照', exact: true })
  const dialog = worktreeComposer(page)
  const prompt = page
    .locator('[data-sonner-toast]')
    .filter({ hasText: '绑定版本目标需要单独打开 member-beta' })
  const row = page.locator('[role=button]').filter({ has: beta })
  const scope = () =>
    page.evaluate(() => window.__store!.getState().taskPageData.workbenchTaskScope)
  async function selected(want: string[]) {
    await picker.click()
    for (const name of [...names, 'project-A', 'project-B']) {
      const item = choice(name)
      await expect(item).toBeVisible()
      await expect(item.locator(':scope > svg')).toHaveCSS(
        'opacity',
        want.includes(name) ? '0.7' : '0'
      )
    }
    await page.keyboard.press('Escape')
    await expect(menu).toBeHidden()
  }
  async function check(two: boolean) {
    await expect(beta).toBeVisible()
    await (two ? expect(alpha).toBeVisible() : expect(alpha).toHaveCount(0))
    await expect(other).toHaveCount(0)
    await expect(page.getByRole('heading', { name: /needle CodeHub/ })).toHaveCount(0)
    await selected(two ? names : [names[1]])
    const data = await scope()
    expect(data).toMatchObject({ version, project: { cycleId: cycle } })
    expect(data?.references).toContainEqual(
      expect.objectContaining({ number: 31, repository: entries[1].repository, goalId: 'ship' })
    )
    return `版本 ${data!.version}，勾选「${await picker.innerText()}」，清单含 ${(await alpha.count()) + (await beta.count())} 条成员议题。`
  }
  async function enter() {
    if (!(await page.locator('[data-screen="wall"]').isVisible())) {
      await wall.click()
    }
    const card = page.locator('.pcard').filter({ has: page.getByText('Business', { exact: true }) })
    await card.getByRole('button', { name: /^任务/ }).click()
    return check(true)
  }
  async function narrow() {
    await picker.click()
    await choice(names[0]).click()
    if (await menu.isVisible()) {
      await page.keyboard.press('Escape')
    }
    const result = await check(false)
    expect(await read()).toEqual(initial)
    return `${result} 未新增独立仓。`
  }
  async function start() {
    await row.hover()
    await row.locator('[data-contextual-tour-target="tasks-start-workspace"]').click()
    await expect(prompt).toBeVisible()
    expect(await read()).toEqual(initial)
    await expect(dialog).toBeHidden()
    return prompt.innerText()
  }
  async function admit() {
    await prompt.getByRole('button', { name: '添加并继续' }).click()
    await expect(dialog).toBeVisible({ timeout: 30000 })
    const list = await read()
    const registered = list.find((r) => path.relative(paths[1], r.path) === '')!
    expect(list.filter((r) => r !== registered)).toEqual(initial)
    expect(registered.displayName).toBe(names[1])
    expect(git(registered.path, 'remote', 'get-url', 'origin')).toBe(
      `https://${entries[1].repository}.git`
    )
    expect((await probe.jsonValue()).single).toBeGreaterThan(0)
    await expect(dialog.locator('[data-workspace-source-pill]')).toContainText(b)
    const data = await page.evaluate(() => window.__store!.getState().modalData)
    expect(data).toMatchObject({
      initialRepoId: registered.id,
      linkedWorkItem: {
        repoId: registered.id,
        number: 31,
        provider: 'github',
        url: entries[1].url
      },
      workbenchCreation: { repoId: registered.id, goalId: 'ship', version, projectCycleId: cycle }
    })
    return `新登记 ${registered.displayName} 与本机路径、远端相符，创建器关联 ${b} #31。`
  }
  async function back() {
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    const result = await check(false)
    const current = await scope()
    const repo = (await read()).find((r) => r.displayName === names[1])!
    expect(current?.project?.repoIds).toContain(repo.id)
    expect(current?.project?.repoIds).not.toContain(
      Object.keys(ids).find((k) => ids[k] === names[1])
    )
    expect(paths.map((dir) => trees(dir))).toEqual(before)
    return `${result} 已切到正式登记编号，未创建工作树。`
  }
  async function close(info: Parameters<typeof finishTaskSources>[1]) {
    try {
      expect((await probe.jsonValue()).wrong).toEqual([])
    } finally {
      await probe.dispose()
      await finishTaskSources(source, info)
    }
  }
  return {
    probe,
    read,
    initial,
    before,
    paths,
    enter,
    narrow,
    start,
    admit,
    back,
    close,
    global,
    wall,
    picker,
    menu,
    choice,
    scope,
    other,
    alpha,
    beta,
    prompt,
    dialog,
    selected
  }
}
