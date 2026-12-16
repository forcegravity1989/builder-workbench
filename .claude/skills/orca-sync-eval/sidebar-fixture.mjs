import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import { requireFixture } from './support.mjs'

const plan = {
  schema_version: 3,
  version: 'v0.990',
  cycleId: 'eval-plan-1090',
  summary: { progress: '', risks: '' },
  goals: [
    {
      goalId: 'eval-preview',
      title: '合成版面目标',
      owner: 'Monica Evaluation',
      deliverable: '四份本地材料',
      acceptance: '核对材料内容',
      metricTargets: []
    }
  ],
  tasks: []
}
export const longName =
  'Project Alpha with a name that is intentionally wider than the narrow sidebar'
const shortName = 'Project Beta'
function createFixtures(output, extended) {
  const fixtures = []
  const conf = path.join(output, 'empty.gitconfig')
  const template = path.join(output, 'git-template')
  writeFileSync(conf, '')
  mkdirSync(template)
  const clean = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key))
  )
  const env = {
    ...clean,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: conf,
    GIT_TERMINAL_PROMPT: '0',
    GIT_TEMPLATE_DIR: template
  }
  const git = (cwd, ...args) =>
    execFileSync('git', args, {
      cwd,
      env,
      encoding: 'utf8',
      timeout: 10000,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe']
    }).trim()
  for (const [dir, label, names] of [
    [
      'alpha',
      longName,
      [
        'alpha-pin',
        'alpha-normal',
        'alpha-bound',
        ...(extended ? ['alpha-draft-old', 'alpha-draft-new', 'alpha-unknown'] : [])
      ]
    ],
    ['beta', shortName, ['beta-pin', 'beta-normal']]
  ]) {
    const root = path.join(output, dir)
    mkdirSync(root)
    git(root, 'init', '-b', 'main')
    git(root, 'config', 'user.name', 'Synthetic Sidebar Fixture')
    git(root, 'config', 'user.email', 'synthetic@example.invalid')
    writeFileSync(path.join(root, 'README.md'), `# ${label}\n`)
    if (dir === 'alpha') {
      mkdirSync(path.join(root, '.bw/planning/v0.990'), { recursive: true })
      writeFileSync(path.join(root, '.bw/planning/v0.990/data.json'), JSON.stringify(plan))
    }
    git(root, 'add', '.')

    const datedCommit = (stamp, msg) =>
      execFileSync('git', ['commit', '-m', msg], {
        cwd: root,
        env: { ...env, GIT_AUTHOR_DATE: stamp, GIT_COMMITTER_DATE: stamp },
        encoding: 'utf8',
        timeout: 10000,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe']
      })
    datedCommit('2026-10-01T12:00:00Z', 'Synthetic evidence fixture')
    if (dir === 'alpha' && extended) {
      const seed = plan
      for (const [version, date] of [
        ['v0.987', 2],
        ['v0.986', 3],
        ['v0.989', 4],
        ['v0.990', 5]
      ]) {
        const folder = path.join(root, '.bw/planning', version)
        mkdirSync(folder, { recursive: true })
        writeFileSync(
          path.join(folder, 'data.json'),
          JSON.stringify({
            ...seed,
            version,
            cycleId: version === 'v0.990' ? seed.cycleId : `eval-plan-${version}`,
            summary: { progress: `commit day ${date}`, risks: '' }
          })
        )
        git(root, 'add', '.')
        datedCommit(`2026-10-0${date}T12:00:00Z`, `Fixture plan ${version}`)
      }
    }
    const trees = [{ name: dir, path: root }]
    for (const name of names) {
      const tree = path.join(output, name)
      git(root, 'worktree', 'add', '-b', name, tree)
      trees.push({ path: tree, name })
    }
    fixtures.push({ root, label, trees, kind: 'git' })
  }
  const folder = path.join(output, 'folder-only')
  mkdirSync(folder)
  writeFileSync(path.join(folder, 'local.txt'), 'Synthetic folder control')
  fixtures.push({ root: folder, label: 'Folder Control', kind: 'folder', trees: [] })
  return { fixtures, git }
}
export const describe = async (page) =>
  page.evaluate(() => {
    const summary = (el) => ({
      tag: el.tagName,
      role: el.getAttribute('role'),
      label: el.getAttribute('aria-label'),
      title: el.getAttribute('title'),
      text: el.innerText?.replace(/\s+/g, ' ').slice(0, 120),
      disabled: el.getAttribute('aria-disabled') ?? el.disabled,
      expanded: el.getAttribute('aria-expanded'),
      data: Array.from(el.attributes)
        .filter((x) => x.name.startsWith('data-'))
        .map((x) => `${x.name}=${x.value}`),
      rect: ((r) => [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)])(
        el.getBoundingClientRect()
      )
    })
    const s = window.__store.getState()
    return {
      html: document.documentElement.lang,
      size: [innerWidth, innerHeight],
      hover: matchMedia('(hover:hover)').matches,
      active: s.activeWorktreeId,
      sidebar: s.sidebarOpen,
      group: s.groupBy,
      sort: s.sortBy,
      repos: s.repos.map(({ id, path, displayName }) => ({ id, path, displayName })),
      worktrees: Object.values(s.worktreesByRepo)
        .flat()
        .map(({ id, displayName, branch, workbenchVersionBinding }) => ({
          id,
          displayName,
          branch,
          workbenchVersionBinding
        })),
      rows: Array.from(
        document.querySelectorAll(
          'button,[role=button],[role=option], [data-sidebar-content-shell]'
        )
      )
        .filter((x) => x.getBoundingClientRect().width > 0)
        .map(summary),
      text: document.body.innerText.slice(0, 3500)
    }
  })
export async function survey(ctx, caseId, extended) {
  const { page, config } = ctx
  requireFixture(config.isolated === true, '侧栏验收仅限隔离测试环境')
  const active = await page.evaluate(() => {
    const state = window.__store.getState()
    return {
      profile: state.activeOrcaProfileId,
      projects: state.repos.length,
      filters: state.filterRepoIds.length,
      hosts: state.visibleWorkspaceHostIds,
      sidebar: state.sidebarOpen,
      group: state.groupBy,
      width: innerWidth,
      hover: matchMedia('(hover:hover)').matches
    }
  })
  requireFixture(
    active.profile === config.profile &&
      active.projects === 0 &&
      active.filters === 0 &&
      active.hosts === null &&
      active.sidebar &&
      active.group === 'repo',
    '需要指定空白 profile、展开的侧栏、按项目分组及默认筛选'
  )
  requireFixture(
    active.width > 1100 && active.hover,
    '需要简体中文、鼠标悬停能力及宽度大于 1100 的 Electron 窗口'
  )
  const onboarding = await page.evaluate(() => window.api.onboarding.get())
  if (onboarding.closedAt === null) {
    const modal = page.locator('[data-onboarding-modal]')
    await modal.waitFor({ timeout: 20000 })
    await page.keyboard.press('Escape')
    await page
      .getByRole('dialog', { name: /跳过.*引导|Skip onboarding/ })
      .getByRole('button', { name: /^(跳过|Skip)$/ })
      .evaluate((button) => button.click())
    await modal.waitFor({ state: 'hidden' })
  }
  requireFixture(
    await page
      .getByRole('button', { name: /\u5de5\u4f5c\u533a\u9009\u9879/ })
      .first()
      .isVisible(),
    'Workspace options must be visible in Simplified Chinese'
  )
  const output = mkdtempSync(
    path.join(path.resolve(config.output, config.stage, caseId), 'fixture-')
  )
  const { fixtures, git } = createFixtures(output, extended)
  ctx.step('注册合成本地项目和工作树')
  const setup = await page.evaluate(async (fx) => {
    const state = () => window.__store.getState()
    const list = []
    for (const item of fx) {
      const added = await state().addRepoPath(item.root, item.kind, { runtimeEnvironmentId: null })
      if (!added && item.kind === 'folder') {
        continue
      }
      if (!added) {
        throw new Error(`Could not add synthetic repo ${item.root}`)
      }
      await state().updateRepo(added.id, {
        displayName: item.label,
        ...(item.kind === 'git' ? { externalWorktreeVisibility: 'show' } : {})
      })
      await state().fetchWorktrees(added.id, { requireAuthoritative: true })
      list.push({
        id: added.id,
        name: added.displayName,
        expectedTrees: item.trees.map(({ name }) => name)
      })
    }
    return list
  }, fixtures)
  await page.waitForFunction(
    (list) => {
      const { worktreesByRepo } = window.__store.getState()
      return list.every(({ id, expectedTrees }) =>
        expectedTrees.every((name) =>
          worktreesByRepo[id]?.some(({ path }) => path.replaceAll('\\', '/').endsWith(`/${name}`))
        )
      )
    },
    setup,
    { timeout: 10000 }
  )
  const bound = await page.evaluate(
    async ({ projects, extended }) => {
      const { worktreesByRepo } = window.__store.getState()
      const list = projects.map(({ id, name }) => ({
        id,
        name,
        trees: (worktreesByRepo[id] ?? []).map(({ id, path }) => ({
          id,
          path: path.replaceAll('\\', '/')
        }))
      }))
      const id = list[0].trees.find((tree) => tree.path.endsWith('/alpha-bound'))?.id
      const worktree = await window.api.worktrees.updateMeta({
        worktreeId: id,
        updates: {
          workbenchVersionBinding: { schema: 1, version: 'v0.990', workflow: 'acceptance' }
        }
      })

      const extras = []
      for (const [name, version, workflow, createdAt] of extended
        ? [
            ['alpha-draft-old', 'v0.970', 'plan', Date.UTC(2026, 9, 6)],
            ['alpha-draft-new', 'v0.969', 'plan', Date.UTC(2026, 9, 7)],
            ['alpha-unknown', 'v0.999', 'acceptance', Date.UTC(2026, 9, 8)]
          ]
        : []) {
        const worktreeId = list[0].trees.find((tree) => tree.path.endsWith(`/${name}`))?.id
        if (!worktreeId) {
          throw new Error(`Missing fixture ${name}`)
        }
        const added = await window.api.worktrees.updateMeta({
          worktreeId,
          updates: { createdAt, workbenchVersionBinding: { schema: 1, version, workflow } }
        })
        extras.push({ worktreeId, createdAt: added.createdAt, version })
      }
      await window.__store.getState().fetchWorktrees(list[0].id, { requireAuthoritative: true })
      return { list, worktree, extras }
    },
    { projects: setup, extended }
  )
  await ctx.shot('合成项目与版本目录')
  return { bound, fixtures, git }
}
