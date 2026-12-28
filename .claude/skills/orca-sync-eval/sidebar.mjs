import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { Blocked, requireFixture } from './support.mjs'

const samePath = (a, b) =>
  path.win32.normalize(a).toLowerCase() === path.win32.normalize(b).toLowerCase()

async function skipOnboarding(page) {
  const onboarding = await page.evaluate(() => window.api.onboarding.get())
  if (onboarding.closedAt !== null) {
    return
  }
  const modal = page.locator('[data-onboarding-modal]')
  await modal.waitFor({ timeout: 20000 })
  await page.keyboard.press('Escape')
  await page
    .getByRole('dialog', { name: /跳过.*引导|Skip onboarding/ })
    .getByRole('button', { name: /^(跳过|Skip)$/ })
    .evaluate((button) => button.click())
  await modal.waitFor({ state: 'hidden' })
}

async function showWall(page) {
  const wall = page.locator('.wb-wall-page[data-screen=wall]')
  if (!(await wall.isVisible())) {
    await page.getByRole('button', { name: '项目墙', exact: true }).click()
  }
  await wall.waitFor()
  return wall
}

const version = 'v0.990'
const projects = ['Sidebar primary fixture', 'Sidebar excluded fixture']
const directory = '[data-workbench-version-section]'
const workspaceOptions = /工作区选项|Workspace options/
const hostOption = /合并显示多个主机|Merge workspaces across hosts/
const versionOption = /显示版本目录|Show version directory/

export async function sidebar(ctx) {
  const { config, page } = ctx
  requireFixture(config.isolated === true, 'M041 仅限隔离测试环境')
  const active = await page.evaluate(() => {
    const state = window.__store.getState()
    return {
      profile: state.activeOrcaProfileId,
      repoCount: state.repos.length,
      filter: state.filterRepoIds
    }
  })
  requireFixture(
    active.profile === config.profile && active.repoCount === 0 && active.filter.length === 0,
    'M041 需要指定的空白 profile，已有项目或项目筛选时停止'
  )
  const out = mkdtempSync(path.join(path.resolve(config.output, config.stage, 'M041'), 'fixture-'))
  ctx.step('prepare isolated Git projects and bound worktrees')
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key)))
  env.GIT_CONFIG_GLOBAL = path.join(out, 'empty.gitconfig')
  env.GIT_CONFIG_NOSYSTEM = '1'
  writeFileSync(env.GIT_CONFIG_GLOBAL, '')
  const createRepo = (name, index) => {
    const repoPath = path.join(out, `repo-${index}`)
    mkdirSync(path.join(repoPath, '.bw'), { recursive: true })
    const git = (...args) =>
      execFileSync('git', ['-c', 'commit.gpgsign=false', ...args], {
        cwd: repoPath,
        env,
        encoding: 'utf8',
        timeout: 10000
      }).trim()
    git('init', '--initial-branch=main', '--template=')
    git('config', 'user.name', 'Sidebar fixture')
    git('config', 'user.email', 'fixture@test.invalid')
    writeFileSync(path.join(repoPath, '.bw/project.toml'), `name = "${name}"\n`)
    git('add', '-A')
    git('commit', '-m', 'Add isolated project')
    const remote = path.join(out, `origin-${index}.git`)
    git('clone', '--bare', '.', remote)
    git('remote', 'add', 'origin', remote)
    git('fetch', 'origin')
    return repoPath
  }
  const fixturePaths = projects.map(createRepo)
  await skipOnboarding(page)
  const workspaceDir = path.join(out, 'worktrees')
  mkdirSync(workspaceDir)
  await page.evaluate(
    (dir) => window.__store.getState().updateSettings({ workspaceDir: dir }),
    workspaceDir
  )
  const repos = await page.evaluate(async (paths) => {
    for (const repoPath of paths) {
      await window.__store.getState().addRepoPath(repoPath)
    }
    return window.__store.getState().repos
  }, fixturePaths)
  const [primary, excluded] = fixturePaths.map((p) => repos.find((repo) => samePath(repo.path, p)))
  assert.ok(primary && excluded)
  const trees = await page.evaluate(
    async ({ repoIds, version }) => {
      const prepared = await window.api.runtime.call({
        method: 'workbench.versionWorkspace.prepare',
        params: { repoId: repoIds[0], hostId: 'local', version }
      })
      if (!prepared.ok || !prepared.result?.ok) {
        throw new Error(JSON.stringify(prepared))
      }
      for (const id of repoIds) {
        await window.__store.getState().fetchWorktrees(id)
      }
      const { worktreesByRepo } = window.__store.getState()
      return {
        primary: worktreesByRepo[repoIds[0]],
        excluded: worktreesByRepo[repoIds[1]],
        bound: prepared.result.value.steps.find((step) => step.workflow === 'plan').worktreeId
      }
    },
    { repoIds: [primary.id, excluded.id], version }
  )
  const bound = trees.primary.find((tree) => tree.id === trees.bound)
  const main = trees.primary.find((tree) => tree.isMainWorktree)
  assert.ok(bound?.workbenchVersionBinding && !bound.isPinned && main && bound.id !== main.id)
  assert.ok(trees.excluded.length)
  const state = () =>
    page.evaluate(() => {
      const { settings, filterRepoIds } = window.__store.getState()
      return {
        mergeHosts: settings.workbenchMergeWorkspaceHosts,
        showVersionDirectory: settings.workbenchShowVersionDirectory,
        filterRepoIds,
        hostHeaders: [...document.querySelectorAll('[data-host-header-drag-id]')].map(
          (el) => el.dataset.hostHeaderDragId
        ),
        ordinaryRows: [...document.querySelectorAll('[data-worktree-sidebar] [data-worktree-id]')]
          .filter((el) => !el.closest('[data-workbench-version-section]'))
          .map((el) => el.dataset.worktreeId)
      }
    })
  const waitForOrdinary = (id, visible = true) =>
    page.waitForFunction(
      ({ id, visible }) =>
        [...document.querySelectorAll('[data-worktree-sidebar] [data-worktree-id]')].some(
          (element) =>
            !element.closest('[data-workbench-version-section]') &&
            element.dataset.worktreeId === id
        ) === visible,
      { id, visible }
    )
  const options = page.getByRole('button', { name: workspaceOptions })
  const hostToggle = page.getByRole('menuitemcheckbox', { name: hostOption })
  const versionToggle = page.getByRole('menuitemcheckbox', { name: versionOption })
  const sidebarToggle = page.getByRole('button', { name: /切换侧边栏|Toggle sidebar/ })
  const checkToggle = async (toggle, value) =>
    assert.equal(await toggle.getAttribute('aria-checked'), String(value))
  const section = page.locator(directory)
  const closeMenu = () => page.keyboard.press('Escape')
  const expand = async (button) => {
    if ((await button.getAttribute('aria-expanded')) !== 'true') {
      await button.click()
    }
  }

  ctx.step('check fresh defaults and select project')
  const wall = await showWall(page)
  const project = wall.getByRole('button', { name: projects[0], exact: true })
  const target = (await project.count())
    ? project
    : wall.locator(`[title="${projects[0]}"]`).first()
  await target.click()
  await options.click()
  await checkToggle(hostToggle, true)
  await checkToggle(versionToggle, true)
  await ctx.shot('默认开启主机合并与版本目录')
  await closeMenu()
  assert.deepEqual((await state()).filterRepoIds, [primary.id])
  for (const tree of trees.excluded) {
    await waitForOrdinary(tree.id, false)
  }
  await waitForOrdinary(trees.bound, false)
  await section.waitFor()
  const versionGroup = section.getByRole('button', {
    name: new RegExp(`^${version.replace('.', '\\.')} (展开或收起|Expand or collapse)$`)
  })
  if (!(await versionGroup.count())) {
    await expand(section.getByRole('button', { name: /^版本$/ }))
  }
  await expand(versionGroup)
  await section.getByRole('button', { name: /^(计划|Plan)$/ }).waitFor()
  const initial = await state()
  assert.deepEqual(initial.hostHeaders, [])
  ctx.check('默认开启主机合并与版本目录，项目筛选生效', true, initial)
  await ctx.shot('合并列表中显示版本目录')

  ctx.step('turn off host merging and verify retained project filter')
  await options.click()
  await hostToggle.click()
  await checkToggle(hostToggle, false)
  await closeMenu()
  const separated = await state()
  assert.equal(separated.mergeHosts, false)
  assert.deepEqual(separated.filterRepoIds, [primary.id])
  for (const tree of trees.excluded) {
    await waitForOrdinary(tree.id, false)
  }
  ctx.check('关闭主机合并后保留项目筛选', true, separated)

  ctx.step('关闭版本目录，检查未固定的计划卡片随之隐藏，主工作树保留')
  await options.click()
  await versionToggle.click()
  await checkToggle(versionToggle, false)
  await closeMenu()
  await section.waitFor({ state: 'hidden' })
  await waitForOrdinary(main.id)
  await waitForOrdinary(trees.bound, false)
  for (const tree of trees.excluded) {
    await waitForOrdinary(tree.id, false)
  }
  ctx.check('关闭版本目录后只保留普通工作树，未固定的绑定工作树不进普通列表', true, {
    bound: trees.bound,
    ...(await state())
  })
  await ctx.shot('隐藏目录后主工作树保留')

  ctx.step('close and reopen sidebar; verify preferences and filter')
  await sidebarToggle.click()
  await options.waitFor({ state: 'hidden' })
  await sidebarToggle.click()
  await options.click()
  await checkToggle(hostToggle, false)
  await checkToggle(versionToggle, false)
  await ctx.shot('重开侧栏后两项均关闭')
  await closeMenu()
  await waitForOrdinary(main.id)
  await waitForOrdinary(trees.bound, false)
  await section.waitFor({ state: 'hidden' })
  const reopened = await state()
  assert.deepEqual(reopened.filterRepoIds, [primary.id])
  ctx.check('侧栏重开后保留两项偏好与项目筛选', true, reopened)
  ctx.issue('双主机分组', new Blocked('当前夹具只有本地主机，缺少第二个隔离主机'))
}
