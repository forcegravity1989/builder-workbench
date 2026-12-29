import { setTimeout as wait } from 'node:timers/promises'
import { isDeepStrictEqual } from 'node:util'
import { openSettings, requireFixture, until } from './support.mjs'

const names = {
  setting: /独立显示「注释页面元素」快捷按钮|Standalone annotate button/i,
  combined: /^(注释、抓取或绘制|Annotate, grab or draw)$/i,
  annotate: /注释页面元素|Annotate page element/i,
  grab: /抓取页面元素|Grab page element/i,
  draw: /在截图上绘制|Draw on screenshot/i,
  copyMarkup: /^(复制标注|Copy markup)$/i,
  copyContents: /复制内容|Copy Contents/i,
  cancel: /^(取消|Cancel)$/i
}
const settingsKey = 'browserStandaloneAnnotateButton'

function fixture(config) {
  const url = URL.canParse(config.M096?.url) && new URL(config.M096.url)
  const marker = config.M096?.content?.['常用链接']
  requireFixture(
    url &&
      ['http:', 'https:'].includes(url.protocol) &&
      ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      typeof marker === 'string' &&
      marker.trim(),
    '需要已登记的 M096 回环常用链接及正文标记'
  )
  return { url: url.href, marker }
}

function layout(page) {
  return page.evaluate(() => {
    const state = window.__store.getState()
    const worktree = state.activeWorktreeId
    return {
      view: state.activeView,
      worktree,
      activeGroup: state.activeGroupIdByWorktree[worktree],
      groups: (state.groupsByWorktree[worktree] ?? []).map(({ id, activeTabId }) => ({
        id,
        activeTabId
      })),
      tabs: (state.browserTabsByWorktree[worktree] ?? []).map(({ id }) => id),
      activeBrowser: state.activeBrowserTabIdByWorktree[worktree] ?? null
    }
  })
}

async function withSetting(page, update) {
  try {
    await openSettings(page, 'browser')
    const toggle = page.getByRole('switch', { name: names.setting })
    await toggle.waitFor()
    return await update(toggle)
  } finally {
    await page.evaluate(() => window.__store.getState().closeSettingsPage())
  }
}

function readSetting(page) {
  return page.evaluate(async (key) => (await window.api.settings.get())[key], settingsKey)
}

async function switchSetting(page, enabled) {
  return withSetting(page, async (toggle) => {
    if ((await toggle.getAttribute('aria-checked')) !== String(enabled)) {
      await toggle.click()
    }
    return observe(
      async () => ({
        checked: (await toggle.getAttribute('aria-checked')) === 'true',
        main: await readSetting(page)
      }),
      (value) => value.checked === enabled && value.main === enabled
    )
  })
}

async function observe(read, accept) {
  const end = Date.now() + 5000
  let value = await read()
  while (!accept(value) && Date.now() < end) {
    await wait(100)
    value = await read()
  }
  return value
}

function guestPoint(web, marker, awaiting = false) {
  return web.evaluate(
    async (guest, inputs) => {
      const point = await guest.executeJavaScript(`(() => {
      const { marker, awaiting } = ${JSON.stringify(inputs)};
      const paragraph = Array.from(document.querySelectorAll('main p')).find(
        (p) => p.textContent === marker
      );
      if (!paragraph || document.readyState !== 'complete') return null;
      if (awaiting && !document.getElementById('__orca-grab-host')?.hasAttribute('data-orca-grab-awaiting')) {
        return null;
      }
      const range = document.createRange();
      range.selectNodeContents(paragraph);
      const { x, y, width, height } = range.getBoundingClientRect();
      if (width <= 0 || height <= 0) return null;
      return { x: x + width / 2, y: y + height / 2 };
    })()`)
      if (!point) {
        return null
      }
      const zoom = guest.getZoomFactor()
      return { x: point.x * zoom, y: point.y * zoom }
    },
    { marker, awaiting }
  )
}

export const annotate = (ctx) => withAnnotation(ctx)

export async function withAnnotation(ctx, editDraft) {
  const { page } = ctx
  const { url, marker } = fixture(ctx.config)
  const initial = await layout(page)
  requireFixture(
    initial.view === 'terminal' &&
      initial.worktree &&
      initial.groups.length === 1 &&
      initial.activeGroup === initial.groups[0].id &&
      initial.tabs.length === 0,
    '需要普通工作区，单分组且无浏览器页签'
  )

  ctx.step('读取浏览器设置初值')
  const original = await withSetting(page, async (toggle) => {
    const enabled = (await toggle.getAttribute('aria-checked')) === 'true'
    const main = await readSetting(page)
    requireFixture(main === undefined || main === enabled, '开关初值与主进程读回不符')
    return { enabled, main }
  })
  ctx.check('开关初值', true, { enabled: original.enabled, main: original.main ?? null })

  const hadHistory = await page.evaluate(
    (url) => window.__store.getState().browserUrlHistory.some((entry) => entry.url === url),
    url
  )
  let tabId
  let changed = false
  try {
    ctx.step('打开本机回环夹具')
    tabId = await page.evaluate(
      ({ worktree, url }) => {
        const state = window.__store.getState()
        if (state.activeWorktreeId === worktree) {
          return state.createBrowserTab(worktree, url, { activate: true })?.id
        }
      },
      { worktree: initial.worktree, url }
    )
    requireFixture(tabId, '未创建测试页签')

    const overlay = page.locator(`[data-browser-overlay-tab-id="${tabId}"]`)
    const web = overlay.locator('webview:visible')
    const standalone = overlay.locator('[data-browser-standalone-annotate-button]')
    const combined = overlay.getByRole('button', { name: names.combined })
    const palette = overlay.locator('[data-browser-annotate-palette]')
    const comment = page.locator('#browser-annotation-comment')
    const menuRow = (tool) => page.getByRole('menuitemcheckbox', { name: names[tool] })
    const openMenu = () => combined.click({ button: 'right' })
    const pick = async (button) => {
      const position = await until(() => guestPoint(web, marker, true).catch(() => null))
      await web.click({ button, position })
    }

    await web.waitFor()
    await until(() => guestPoint(web, marker).catch(() => null))
    const initialGuest = await web.evaluate((guest) => guest.getURL())
    requireFixture(initialGuest === url, '回环夹具已跳转，请检查夹具')
    ctx.check('本机 WebView 已显示回环夹具正文', true)
    const toolbar = async (enabled) => {
      changed = true
      const setting = await switchSetting(page, enabled)
      const applied = setting.checked === enabled && setting.main === enabled
      ctx.check(enabled ? '启用开关后读回设置' : '关闭开关后读回设置', applied, setting)
      if (!applied) {
        return false
      }
      await web.waitFor()
      const current = await layout(page)
      const sameTab =
        current.worktree === initial.worktree &&
        current.activeGroup === initial.activeGroup &&
        current.groups.length === 1 &&
        current.tabs.length === 1 &&
        current.tabs[0] === tabId &&
        current.activeBrowser === tabId &&
        (await web.evaluate((guest) => guest.getURL())) === url
      requireFixture(sameTab, '验证中切换了工作区、分组或测试页')
      const expected = (value) => value.standalone === enabled && value.combined
      const buttons = await observe(
        async () => ({
          standalone: await standalone.isVisible(),
          combined: await combined.isVisible()
        }),
        expected
      )
      ctx.check(enabled ? '启用后的同页工具栏' : '关闭后的同页工具栏', expected(buttons), buttons)
      return expected(buttons)
    }

    ctx.step('启用独立批注并实际点选')
    if ((original.enabled && !(await toolbar(false))) || !(await toolbar(true))) {
      return
    }
    await standalone.click()
    await palette.waitFor()
    await until(async () => (await standalone.getAttribute('aria-pressed')) === 'true')
    await pick('left')
    const card = page.getByRole('dialog').filter({ has: comment })
    await comment.waitFor()
    const target = card.getByText(marker, { exact: true })
    ctx.check('独立按钮点选后的批注目标', await observe(() => target.isVisible(), Boolean))
    await ctx.shot('独立按钮点选后的批注框', overlay)
    if (editDraft) {
      return await editDraft(ctx, { overlay, comment, card })
    }
    await comment.press('Escape')
    await comment.waitFor({ state: 'hidden' })
    const keepsArmed = (await standalone.getAttribute('aria-pressed')) === 'true'
    if (keepsArmed) {
      await standalone.click()
      await palette.waitFor({ state: 'hidden' })
    }
    const guestAwaiting = await observe(
      () =>
        web.evaluate((guest) =>
          guest.executeJavaScript(
            "!!document.getElementById('__orca-grab-host')?.hasAttribute('data-orca-grab-awaiting')"
          )
        ),
      (awaiting) => awaiting === false
    )
    const pressed = await standalone.getAttribute('aria-pressed')
    ctx.check(
      '取消未保存批注后，再点独立按钮退出，网页停止等待点选',
      keepsArmed &&
        pressed === 'false' &&
        guestAwaiting === false &&
        (await guestPoint(web, marker)) !== null,
      { keepsArmed, pressed, guestAwaiting }
    )
    requireFixture(!(await palette.isVisible()), '退出独立批注后仍显示工具面板')

    ctx.step('独立按钮启用时由组合工具抓取')
    await openMenu()
    await menuRow('grab').click()
    await palette.waitFor()
    // A primary click in Grab can copy immediately. The context menu exposes the action without invoking it.
    await pick('right')
    const captured = page.getByRole('menuitem', { name: names.copyContents })
    const confirmation = page.getByRole('menu').filter({ has: captured })
    await captured.waitFor()
    ctx.check('实际抓取夹具后出现可用的复制内容动作', await captured.isEnabled())
    await ctx.shot('抓取确认菜单', confirmation)
    await confirmation.getByRole('menuitem', { name: names.cancel }).click()
    await palette.waitFor({ state: 'hidden' })

    ctx.step('独立按钮启用时由组合工具绘制')
    await openMenu()
    await menuRow('draw').click()
    const markup = overlay.locator('[data-orca-markup-overlay]')
    const image = markup.locator('img')
    const canvas = markup.locator('canvas')
    const copy = palette.getByRole('button', { name: names.copyMarkup })
    await canvas.waitFor()
    await copy.waitFor()
    await until(() => image.evaluate((img) => img.complete && img.naturalWidth > 0))
    const before = await copy.isDisabled()
    const box = await canvas.boundingBox()
    requireFixture(box?.width > 100 && box.height > 100, '绘制画布尺寸不足')
    await page.mouse.move(box.x + box.width * 0.55, box.y + box.height * 0.43)
    await page.mouse.down()
    try {
      await page.mouse.move(box.x + box.width * 0.67, box.y + box.height * 0.58, { steps: 12 })
    } finally {
      await page.mouse.up()
    }
    const after = await observe(() => copy.isEnabled(), Boolean)
    ctx.check('真实笔画使复制标注由禁用变为可用', before && after, { before, after })
    await ctx.shot('截图上绘制真实笔画', overlay)
    await combined.click()
    await canvas.waitFor({ state: 'hidden' })

    ctx.step('关闭独立按钮并检查三合一入口')
    if (!(await toolbar(false))) {
      return
    }
    await openMenu()
    for (const tool of ['annotate', 'grab', 'draw']) {
      const item = menuRow(tool)
      await item.waitFor()
      ctx.check(`三合一菜单中的 ${tool} 入口可用`, await item.isEnabled())
    }
    await ctx.shot('三合一菜单', page.getByRole('menu').filter({ has: menuRow('annotate') }))
    await menuRow('annotate').click()
    await palette.waitFor()
    const entered = (await combined.getAttribute('aria-pressed')) === 'true'
    await combined.click()
    await palette.waitFor({ state: 'hidden' })
    ctx.check(
      '三合一菜单可进入批注，组合按钮可退出',
      entered && (await combined.getAttribute('aria-pressed')) === 'false'
    )
  } finally {
    ctx.step('恢复测试前开关和布局')
    if (tabId) {
      await ctx.attempt('关闭本次创建的页签', async () => {
        await page.evaluate(
          (id) => window.__store.getState().closeBrowserTab(id, { reason: 'cleanup' }),
          tabId
        )
        await until(() =>
          page.evaluate(
            ({ worktree, id }) => {
              const tabs = window.__store.getState().browserTabsByWorktree[worktree] ?? []
              return !tabs.some((tab) => tab.id === id)
            },
            { worktree: initial.worktree, id: tabId }
          )
        )
      })
    }
    if (!hadHistory && tabId) {
      await ctx.attempt('清理本轮新增的回环页历史', async () => {
        const cleared = await page.evaluate((url) => {
          const state = window.__store.getState()
          for (const entry of state.browserUrlHistory) {
            if (entry.url === url) {
              state.removeBrowserHistoryEntry(entry.normalizedUrl)
            }
          }
          return !window.__store.getState().browserUrlHistory.some((entry) => entry.url === url)
        }, url)
        requireFixture(cleared, '回环页历史未清理')
      })
    }
    if (changed) {
      await ctx.attempt('恢复独立批注开关并读回', async () => {
        const setting = await switchSetting(page, original.enabled)
        ctx.check(
          '原开关状态已恢复',
          setting.checked === original.enabled && setting.main === original.enabled,
          {
            ...setting,
            initiallyImplicit: original.main === undefined
          }
        )
      })
    }
    await ctx.attempt('核对布局恢复', async () => {
      const restored = await until(async () => {
        const current = await layout(page)
        return isDeepStrictEqual(current, initial) && current
      })
      ctx.check('工作区、分组、活动页签已恢复', true, restored)
    })
  }
}
