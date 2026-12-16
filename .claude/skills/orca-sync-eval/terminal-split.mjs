import { createFixture } from './fixture.mjs'
import { requireFixture, until } from './support.mjs'

const splitRight = /^(向右拆分终端|Split Terminal Right)$/i

function terminalState() {
  const state = window.__store.getState()
  const worktree = state.activeWorktreeId
  const terminals = [...document.querySelectorAll('.xterm')].filter(
    (terminal) => terminal.offsetWidth > 0 && terminal.checkVisibility()
  )
  return {
    worktree,
    tab: state.activeTabIdByWorktree[worktree],
    sidebarOpen: state.rightSidebarOpen,
    sidebarTab: state.rightSidebarTab,
    headers: document.querySelectorAll('.pane-title-bar').length,
    count: terminals.length,
    terminalFocused: terminals.some((terminal) => terminal.contains(document.activeElement))
  }
}

async function activate(page, worktree) {
  const selector = await page.evaluate((id) => CSS.escape(id), worktree)
  await page.locator(`[role="option"][data-worktree-id=${selector}]:visible`).click()
  const ready = await until(async () => {
    const state = await page.evaluate(terminalState)
    return state.worktree === worktree && state.tab && state.count > 0 && state
  })
  if (ready.terminalFocused) {
    return ready
  }
  await page
    .waitForFunction(() => document.activeElement?.closest('.xterm') != null, null, {
      timeout: 3000
    })
    .catch((error) => {
      if (error.name !== 'TimeoutError') {
        throw error
      }
    })
  return page.evaluate(terminalState)
}

export async function terminalSplit(ctx) {
  const { config, page } = ctx
  requireFixture(config.isolated === true, '终端用例需要一次性隔离实例')
  requireFixture(
    await page.evaluate(() => window.__store.getState().repos.length === 0),
    '终端用例需要空白项目列表'
  )

  ctx.step('建立两个隔离的本地项目并准备工作区入口')
  const worktrees = []
  for (let index = 0; index < 2; index++) {
    const repo = createFixture(config.output)
    const added = await page.evaluate(
      (location) =>
        window.__store.getState().addRepoPath(location, 'git', { runtimeEnvironmentId: null }),
      repo
    )
    requireFixture(added, '合成本地 Git 项目登记失败')
    worktrees.push(
      await until(() =>
        page.evaluate(({ id, path }) => {
          const normalize = (value) => value.replaceAll(String.fromCharCode(92), '/').toLowerCase()
          return window.__store
            .getState()
            .worktreesByRepo[id]?.find((tree) => normalize(tree.path) === normalize(path))?.id
        }, added)
      )
    )
  }

  ctx.step('从工作区 A 打开资源管理器并向右拆分终端')
  if (await page.evaluate(() => window.__store.getState().sidebarOpen === false)) {
    await page.getByRole('button', { name: /^(切换侧边栏|Toggle Sidebar)$/i }).click()
  }
  const [a, b] = worktrees
  const initial = await activate(page, a)
  if (initial.sidebarOpen) {
    await page.keyboard.press('Control+l')
    await page.waitForFunction(() => !window.__store.getState().rightSidebarOpen)
  }
  await page.keyboard.press('Control+Shift+e')
  await page.waitForFunction(() => window.__store.getState().rightSidebarOpen)
  const before = await page.evaluate(terminalState)
  const splitButton = page
    .locator('.pane-title-bar')
    .getByRole('button', { name: splitRight })
    .first()
  ctx.check(
    '资源管理器打开并保持 A 的活动页签',
    before.worktree === a &&
      before.tab === initial.tab &&
      before.sidebarOpen &&
      before.sidebarTab === 'explorer',
    before
  )
  await ctx.shot('A 拆分前')
  await splitButton.click()
  await page.waitForFunction(
    ({ selector, expected }) => {
      const visible = [...document.querySelectorAll(selector)].filter(
        (terminal) => terminal.offsetWidth > 0 && terminal.checkVisibility()
      )
      return visible.length >= expected
    },
    { selector: '.xterm', expected: before.count + 1 }
  )
  const split = await page.evaluate(terminalState)
  ctx.check(
    '向右拆分在 A 的原页签增加一个可见终端',
    split.worktree === a && split.tab === before.tab && split.count === before.count + 1,
    { before, split }
  )
  await ctx.shot('A 拆分后')

  ctx.step('切到工作区 B，再回 A')
  const other = await activate(page, b)
  ctx.check(
    'B 显示自己的终端页签且获得焦点',
    other.worktree === b && other.tab !== split.tab && other.terminalFocused,
    other
  )
  await ctx.shot('B 的活动终端')
  const back = await activate(page, a)
  ctx.check(
    '回到 A 恢复活动页签和分屏',
    back.worktree === a &&
      back.terminalFocused &&
      back.tab === split.tab &&
      back.count === split.count,
    back
  )
  await ctx.shot('回到 A 的分屏')

  ctx.step('从终端用快捷键收起和重开右侧栏')
  ctx.check('回到 A 仍显示资源管理器', back.sidebarOpen && back.sidebarTab === 'explorer', back)
  for (const open of [false, true]) {
    if ((await page.evaluate(terminalState)).sidebarOpen === open) {
      continue
    }
    await page.keyboard.press('Control+l')
    await page.waitForFunction(
      (expected) => window.__store.getState().rightSidebarOpen === expected,
      open
    )
    const current = await page.evaluate(terminalState)
    const label = open ? '右侧栏打开' : '右侧栏收起'
    ctx.check(
      `${label}时保留 A 的页签、分屏和终端焦点`,
      current.worktree === a &&
        current.tab === split.tab &&
        current.count === split.count &&
        current.terminalFocused &&
        (!open || current.sidebarTab === 'explorer'),
      current
    )
    ctx.check(
      `${label}时仍能使用页头拆分控件`,
      (await splitButton.isVisible()) && (await splitButton.isEnabled())
    )
    await ctx.shot(label)
  }
}
