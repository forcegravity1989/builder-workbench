import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { assertFixture } from './fixture.mjs'
import { requireFixture, until } from './support.mjs'

const trigger = (page) => page.getByRole('button', { name: /^(Quick Links|常用链接)[,，]/ })
const panel = (page) => page.getByRole('dialog').filter({ hasText: /Quick Links|常用链接/ })
const row = (page, name) =>
  panel(page)
    .locator('[role="button"]')
    .filter({ has: page.getByText(name, { exact: true }) })
const urlInput = (page) => panel(page).getByPlaceholder('https://example.com')
const legacyFile = (repo) => path.join(repo, '.bw', 'quick-links.json')

async function toggle(page, visible) {
  const point = await page.locator('[data-orca-status-bar]').evaluate((bar) => {
    const bounds = bar.getBoundingClientRect()
    const y = (bounds.top + bounds.bottom) / 2
    for (let x = bounds.right - 8; x >= bounds.left + 8; x -= 8) {
      const target = document.elementFromPoint(x, y)
      if (
        bar.contains(target) &&
        !target.closest('[data-status-bar-context-menu-exempt],[data-floating-terminal-toggle]')
      ) {
        return { x, y }
      }
    }
    return null
  })
  requireFixture(point, '状态栏无可打开菜单的位置')
  const item = page.getByRole('menuitemcheckbox', { name: /^(Quick Links|常用链接)$/ })
  await until(async () => {
    if ((await trigger(page).isVisible()) === visible) {
      return true
    }
    if (!(await item.isVisible())) {
      await page.mouse.click(point.x, point.y, { button: 'right' })
    }
    const checked = await item.getAttribute('aria-checked', { timeout: 700 }).catch(() => null)
    if (checked === null) {
      return false
    }
    requireFixture(checked === String(!visible), '状态栏菜单初值与预期不符')
    // The floating menu can remount during pointer movement. Activate its checkbox by keyboard.
    await item.press('Enter', { timeout: 700 }).catch(() => {})
    return (await trigger(page).isVisible()) === visible
  })
  if (await item.isVisible()) {
    await page.keyboard.press('Escape')
  }
  await trigger(page).waitFor({ state: visible ? 'visible' : 'hidden' })
}

async function open(page) {
  if (!(await panel(page).isVisible())) {
    await trigger(page).click()
  }
  await panel(page).waitFor()
}

async function close(page) {
  if (await panel(page).isVisible()) {
    await trigger(page).click()
  }
  await panel(page).waitFor({ state: 'hidden' })
}

async function selectProject(page, repoPath) {
  const target = await until(() =>
    page.evaluate((expectedPath) => {
      const state = window.__store.getState()
      const normalize = (value) => value.replaceAll('\\', '/').toLowerCase()
      const repo = state.repos.find(({ path }) => normalize(path) === normalize(expectedPath))
      const tree =
        repo &&
        state.worktreesByRepo[repo.id]?.find(
          ({ path }) => normalize(path) === normalize(expectedPath)
        )
      return tree && { id: tree.id, repoId: repo.id, selector: CSS.escape(tree.id) }
    }, repoPath)
  )
  await page.locator(`[role="option"][data-worktree-id=${target.selector}]:visible`).click()
  await page.waitForFunction(({ id, repoId }) => {
    const state = window.__store.getState()
    return state.activeWorktreeId === id && state.activeRepoId === repoId
  }, target)
}

async function action(page, draft, name) {
  const item = row(page, draft.name)
  await item.hover()
  await item.getByRole('button', { name }).click()
}

async function save(page, draft) {
  await panel(page)
    .getByPlaceholder(/^(Name|名称)$/)
    .fill(draft.name)
  await urlInput(page).fill(draft.url)
  await panel(page)
    .getByRole('button', { name: /^(Save|保存)$/ })
    .click()
  await row(page, draft.name).waitFor()
}

// Read the on-disk document, not the renderer cache or the IPC that could import a legacy file.
function reader(userData) {
  requireFixture(
    typeof userData === 'string' && path.isAbsolute(userData),
    'M147.userData 须为本轮隔离实例的应用数据目录'
  )
  const file = path.join(realpathSync(userData), 'orca-quick-links.json')
  return (repo, matches) => {
    const root = repo.replaceAll('\\', '/')
    const key = JSON.stringify([null, process.platform === 'win32' ? root.toLowerCase() : root])
    return until(() => {
      if (!existsSync(file)) {
        return false
      }
      const data = JSON.parse(readFileSync(file, 'utf8'))
      const entry = data.projects?.[key]
      if (!entry) {
        return false
      }
      if (data.schemaVersion !== 1 || entry.schemaVersion !== 1 || !Array.isArray(entry.links)) {
        throw new Error('常用链接应用数据格式不符')
      }
      const defaults = entry.links.filter((link) =>
        ['ql_default_w3', 'ql_default_emeeting'].includes(link.id)
      )
      const custom = entry.links.filter((link) => !defaults.includes(link))
      return (
        defaults.length === 2 &&
        defaults.some((link) => link.id === 'ql_default_w3') &&
        defaults.some((link) => link.id === 'ql_default_emeeting') &&
        matches(custom) && { custom, all: entry.links }
      )
    })
  }
}

async function checkList(page, { all }) {
  await until(async () => {
    const label = await trigger(page).getAttribute('aria-label')
    return (
      label?.match(/\d+$/)?.[0] === String(all.length) &&
      (await panel(page).locator('[role="button"]').count()) === all.length &&
      (await Promise.all(all.map((link) => row(page, link.name).isVisible()))).every(Boolean)
    )
  })
  return { count: all.length }
}

function clipboardMatches(url) {
  return (
    execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        '[Console]::Write([bool]((Get-Clipboard -Raw -ErrorAction Stop) -ceq $env:BW_EVAL_M147_URL))'
      ],
      {
        env: { ...process.env, BW_EVAL_M147_URL: url },
        encoding: 'utf8',
        timeout: 5000
      }
    ).trim() === 'True'
  )
}

export async function favorites(ctx) {
  const fixture = ctx.config.M147
  const base = URL.canParse(ctx.config.M096?.url) && new URL(ctx.config.M096.url)
  const marker = ctx.config.M096?.content?.['常用链接']
  requireFixture(
    base &&
      ['http:', 'https:'].includes(base.protocol) &&
      ['localhost', '127.0.0.1', '[::1]'].includes(base.hostname) &&
      !base.username &&
      !base.password &&
      !base.search &&
      !base.hash &&
      typeof marker === 'string' &&
      marker.trim(),
    '需要 M096 的回环夹具地址和正文标记'
  )
  requireFixture(
    Array.isArray(fixture?.repos) &&
      fixture.repos.length === 2 &&
      fixture.repos.every((repo) => typeof repo === 'string' && path.isAbsolute(repo)),
    '需要两个已登记、主工作树可见的合成 Git 项目'
  )
  const [a, b] = fixture.repos.map((repo) => realpathSync(repo))
  assertFixture(a)
  assertFixture(b)
  const target = realpathSync(ctx.config.target).toLowerCase()
  requireFixture(
    a.toLowerCase() !== b.toLowerCase() && [a, b].every((repo) => repo.toLowerCase() !== target),
    '项目夹具必须彼此隔离且不得使用被测仓'
  )
  const fileLinks = reader(fixture.userData)
  const legacy = { id: path.basename(a), name: 'M147 legacy', url: 'http://127.0.0.1/legacy' }
  const legacyIntact = () =>
    existsSync(legacyFile(a)) &&
    readFileSync(legacyFile(a), 'utf8') === JSON.stringify({ schemaVersion: 1, links: [legacy] }) &&
    !existsSync(legacyFile(b))
  requireFixture(legacyIntact(), '登记前用 fixture.mjs 的 M147 参数准备 A，B 使用空仓')
  const noCustom = (links) => links.length === 0
  // Match the UI and the isolated store to this run. The loopback server only accepts /check.
  base.hash = `m147=${randomUUID()}`
  const original = { name: 'M147 fixture A', url: base.href }
  const edited = { name: 'M147 fixture edited', url: `${base.href}-edited` }

  let page = ctx.page
  await selectProject(page, a)
  const initialVisible = await trigger(page).isVisible()
  try {
    ctx.step('在状态栏菜单启用常用链接')
    if (initialVisible) {
      await toggle(page, false)
    }
    await toggle(page, true)
    ctx.check('启用后入口可见', await trigger(page).isVisible())
    await open(page)
    const migrated = await fileLinks(
      a,
      (links) =>
        links.length === 1 &&
        links[0].id === legacy.id &&
        links[0].name === legacy.name &&
        links[0].url === legacy.url
    )
    ctx.check(
      'A 的旧链接已迁入应用数据，原文件保留',
      legacyIntact(),
      await checkList(page, migrated)
    )
    await ctx.shot('首次导入的旧链接', panel(page))
    await action(page, legacy, /^(Delete|删除)$/)
    await checkList(page, await fileLinks(a, noCustom))

    ctx.step('新增并通过内置浏览器打开')
    await panel(page)
      .getByRole('button', { name: /^(Add|添加|新增)$/ })
      .click()
    await save(page, original)
    const added = await fileLinks(
      a,
      (links) =>
        links.length === 1 &&
        links[0].id &&
        links[0].url === original.url &&
        links[0].name === original.name
    )
    const [saved] = added.custom
    ctx.check('应用数据与 A 新增后的列表和计数一致', legacyIntact(), await checkList(page, added))
    await ctx.shot('新增链接', panel(page))
    await row(page, original.name).click({ position: { x: 14, y: 15 } })
    await close(page)
    const web = page.locator('[data-browser-overlay-tab-id] webview:visible')
    await until(() =>
      web
        .evaluate(
          (guest) =>
            guest.executeJavaScript(
              "document.readyState === 'complete' && { url: location.href, body: document.body.innerText }"
            ),
          undefined,
          { timeout: 1200 }
        )
        .then((value) => value?.url === original.url && value.body.includes(marker))
        .catch(() => false)
    )
    ctx.check('内置浏览器当前文档与原地址、正文标记一致', true)
    await ctx.shot('内置浏览器实际载入回环夹具')

    ctx.step('复制原地址并编辑链接')
    await open(page)
    if (fixture.clipboard === true) {
      requireFixture(!clipboardMatches(original.url), '复制前剪贴板必须与测试原地址不同')
      await action(page, original, /^(Copy|复制)$/)
      await until(() => clipboardMatches(original.url))
      ctx.check('系统剪贴板精确读回原地址', true)
    } else {
      await ctx.attempt('复制原地址', () => requireFixture(false, '需要当轮授权覆盖本机测试剪贴板'))
    }
    await action(page, original, /^(Edit|编辑)$/)
    ctx.check('编辑表单读回原地址', (await urlInput(page).inputValue()) === original.url)
    await save(page, edited)
    const hasEdit = (links) =>
      links.length === 1 &&
      links[0].id === saved.id &&
      links[0].url === edited.url &&
      links[0].name === edited.name
    const updated = await fileLinks(a, hasEdit)
    ctx.check('A 的同一链接已持久化新名称和地址', legacyIntact(), await checkList(page, updated))
    await close(page)

    ctx.step('重开应用并切换项目')
    await ctx.restart()
    page = ctx.page
    await selectProject(page, a)
    await open(page)
    await checkList(page, await fileLinks(a, hasEdit))
    await action(page, edited, /^(Edit|编辑)$/)
    ctx.check('重开后读回编辑结果', (await urlInput(page).inputValue()) === edited.url)
    await panel(page)
      .getByRole('button', { name: /^(Cancel|取消)$/ })
      .click()
    await close(page)
    await selectProject(page, b)
    await open(page)
    const other = await fileLinks(b, noCustom)
    ctx.check('B 只显示默认链接，没有 A 的链接', legacyIntact(), await checkList(page, other))
    await ctx.shot('另一项目只显示默认链接', panel(page))
    await close(page)
    await selectProject(page, a)
    await open(page)
    await row(page, edited.name).waitFor()
    ctx.check('切回项目 A 后保留编辑结果', true)

    ctx.step('删除并重开应用')
    await action(page, edited, /^(Delete|删除)$/)
    const removed = await fileLinks(a, noCustom)
    ctx.check('删除后 A 只保留默认链接', legacyIntact(), await checkList(page, removed))
    await close(page)
    await ctx.restart()
    page = ctx.page
    await selectProject(page, a)
    await open(page)
    const deleted = await fileLinks(a, noCustom)
    await fileLinks(b, noCustom)
    ctx.check(
      '重启后两项目均无自建链接，旧文件未改且未重新导入',
      legacyIntact(),
      await checkList(page, deleted)
    )
    await ctx.shot('重启后 A 只显示默认链接', panel(page))
  } finally {
    if (!ctx.page.isClosed()) {
      await ctx.attempt('恢复状态栏显示设置', async () => {
        await close(ctx.page)
        if ((await trigger(ctx.page).isVisible()) !== initialVisible) {
          await toggle(ctx.page, initialVisible)
        }
      })
    }
  }
}
