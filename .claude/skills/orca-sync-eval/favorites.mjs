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
const linkFile = (repo) => path.join(repo, '.bw', 'quick-links.json')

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

async function fileLinks(repo, matches) {
  return until(() => {
    let document
    try {
      document = JSON.parse(readFileSync(linkFile(repo), 'utf8').replace(/^\uFEFF/, ''))
    } catch (error) {
      if (error.code === 'ENOENT' || error instanceof SyntaxError) {
        return false
      }
      throw error
    }
    return (
      document.schemaVersion === 1 &&
      Array.isArray(document.links) &&
      matches(document.links) &&
      document.links
    )
  })
}

async function empty(page) {
  await panel(page)
    .getByText(/No quick links yet|暂无常用链接|还没有常用链接|尚无常用链接/)
    .waitFor()
  return (
    (await panel(page).locator('[role="button"]').count()) === 0 &&
    (await trigger(page).getAttribute('aria-label'))?.endsWith('0') === true
  )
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
    a.toLowerCase() !== b.toLowerCase() &&
      [a, b].every((repo) => repo.toLowerCase() !== target && !existsSync(linkFile(repo))),
    '项目夹具必须彼此隔离、位于 Git 根目录且没有常用链接文件'
  )
  const original = { name: 'M147 fixture A', url: base.href }
  const edited = { name: 'M147 fixture edited', url: `${base.href}?m147=edited` }
  if (fixture.clipboard === true) {
    base.searchParams.set('m147', randomUUID())
    original.url = base.href
  }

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
    requireFixture(await empty(page), '项目 A 常用链接初态非空')

    ctx.step('新增并通过内置浏览器打开')
    await panel(page)
      .getByRole('button', { name: /^(Add|添加|新增)$/ })
      .click()
    await save(page, original)
    const [saved] = await fileLinks(
      a,
      (links) =>
        links.length === 1 &&
        links[0].id &&
        links[0].url === original.url &&
        links[0].name === original.name
    )
    ctx.check('独立读回项目 A 的新增链接', true)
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
    await fileLinks(a, hasEdit)
    ctx.check('项目 A 的同一链接已持久化新名称和地址', true)
    await close(page)

    ctx.step('重开应用并切换项目')
    await ctx.restart()
    page = ctx.page
    await selectProject(page, a)
    await open(page)
    await action(page, edited, /^(Edit|编辑)$/)
    ctx.check('重开后读回编辑结果', (await urlInput(page).inputValue()) === edited.url)
    await panel(page)
      .getByRole('button', { name: /^(Cancel|取消)$/ })
      .click()
    await close(page)
    await selectProject(page, b)
    await open(page)
    ctx.check('项目 B 界面为空且没有常用链接文件', (await empty(page)) && !existsSync(linkFile(b)))
    await ctx.shot('另一项目无常用链接', panel(page))
    await close(page)
    await selectProject(page, a)
    await open(page)
    await row(page, edited.name).waitFor()
    ctx.check('切回项目 A 后保留编辑结果', true)

    ctx.step('删除并重开应用')
    await action(page, edited, /^(Delete|删除)$/)
    ctx.check('删除后项目 A 界面已清空', await empty(page))
    await fileLinks(a, (links) => links.length === 0)
    await close(page)
    await ctx.restart()
    page = ctx.page
    await selectProject(page, a)
    await open(page)
    const deleted = await empty(page)
    await fileLinks(a, (links) => links.length === 0)
    ctx.check('删除结果跨进程保留且项目 B 未产生文件', deleted && !existsSync(linkFile(b)))
    await ctx.shot('重开后链接仍为空', panel(page))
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
