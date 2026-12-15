import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { isDeepStrictEqual } from 'node:util'
import { Blocked, requireFixture, until } from './support.mjs'

function deferred() {
  let open
  const pending = new Promise((resolve) => {
    open = resolve
  })
  return { pending, open }
}

const respond = (response, contentType, body) =>
  response
    .writeHead(200, {
      'Content-Type': contentType,
      'Cache-Control': 'no-store'
    })
    .end(body)

async function listen(server, hostname) {
  server.listen(0, hostname)
  await once(server, 'listening')
  return server.address().port
}

async function iconFixture() {
  const requests = []
  const refresh = deferred()
  const landing = deferred()
  const announce = deferred()
  const blue =
    '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="#2563eb"/><circle cx="16" cy="16" r="9" fill="white"/></svg>'
  const orange =
    '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="#c2410c"/><path d="M16 5 28 27H4Z" fill="white"/></svg>'
  let loads = 0
  const b = createServer(async (request, response) => {
    requests.push({ site: 'B', path: request.url, time: Date.now() })
    if (request.url === '/orange.svg') {
      return respond(response, 'image/svg+xml', orange)
    }
    if (request.url === '/announce') {
      await announce.pending
      return respond(response, 'text/plain', 'ready')
    }
    if (request.url === '/landing') {
      await landing.pending
      return respond(
        response,
        'text/html',
        `<!doctype html><title>M098 site B</title>
        <link rel="icon" href="data:," id="icon"><main>M098 SITE B LANDING</main>
        <script>fetch('/announce').then(r => r.text()).then(() => {
          document.getElementById('icon').href = '/orange.svg'
        })</script>`
      )
    }
    response.writeHead(404).end()
  })
  const portB = await listen(b, '127.0.0.1')
  const siteB = `http://localhost:${portB}`
  const a = createServer(async (request, response) => {
    requests.push({ site: 'A', path: request.url, time: Date.now() })
    if (request.url === '/blue.svg') {
      return respond(response, 'image/svg+xml', blue)
    }
    if (request.url === '/redirect') {
      return response
        .writeHead(302, { Location: `${siteB}/landing`, 'Cache-Control': 'no-store' })
        .end()
    }
    if (request.url === '/same' || request.url === '/start') {
      const visit = request.url === '/start' ? ++loads : 0
      if (visit === 2) {
        await refresh.pending
      }
      const marker = visit ? `M098 SITE A START ${visit}` : 'M098 SITE A SAME'
      return respond(
        response,
        'text/html',
        `<!doctype html><title>${marker}</title>
        <link rel="icon" href="/blue.svg"><main>${marker}</main>`
      )
    }
    response.writeHead(404).end()
  })
  let portA
  try {
    portA = await listen(a, '127.0.0.1')
  } catch (error) {
    await closeServer(b)
    throw error
  }
  const siteA = `http://127.0.0.1:${portA}`
  return {
    siteA,
    siteB,
    refresh,
    landing,
    announce,
    count: (site, route) =>
      requests.filter((request) => request.site === site && request.path === route).length,
    close: async () => {
      refresh.open()
      landing.open()
      announce.open()
      const results = await Promise.allSettled([closeServer(a), closeServer(b)])
      const failure = results.find(({ status }) => status === 'rejected')
      if (failure) {
        throw failure.reason
      }
    }
  }
}

function closeServer(server) {
  return new Promise((resolve, reject) => {
    server.close((error) =>
      error && error.code !== 'ERR_SERVER_NOT_RUNNING' ? reject(error) : resolve()
    )
    server.closeAllConnections()
  })
}

function layout(page, worktreeId = null) {
  return page.evaluate((id) => {
    const state = window.__store.getState()
    const worktree = id ?? state.activeWorktreeId
    const groups = state.groupsByWorktree[worktree] ?? []
    const group = state.activeGroupIdByWorktree[worktree] ?? null
    return {
      worktree,
      activeWorktree: state.activeWorktreeId,
      group,
      activeTab: groups.find(({ id }) => id === group)?.activeTabId ?? null,
      groups: groups.map(({ id, tabOrder, activeTabId }) => ({ id, tabOrder, activeTabId })),
      tree: state.layoutByWorktree[worktree] ?? null
    }
  }, worktreeId)
}

export async function favicon(ctx) {
  const { page, step, check, shot } = ctx
  const before = await layout(page)
  requireFixture(before.worktree, '请先打开可用的工作区')
  let tab
  let observing = false
  const fixture = await iconFixture()
  const { siteA, siteB } = fixture
  const urls = [`${siteA}/start`, `${siteA}/same`, `${siteA}/redirect`, `${siteB}/landing`]
  const iconA = `${siteA}/blue.svg`
  const iconB = `${siteB}/orange.svg`
  try {
    step('打开本机站点 A 并确认真实图标')
    tab = await page.evaluate(
      ({ urls, worktreeId }) => {
        const state = window.__store.getState()
        if (
          state.activeWorktreeId !== worktreeId ||
          state.browserUrlHistory.some((entry) => urls.includes(entry.url))
        ) {
          throw new Error('M098 fixture conflict')
        }
        const url = urls[0]
        return state.createBrowserTab(worktreeId, url, { activate: true })?.id
      },
      { urls, worktreeId: before.worktree }
    )
    assert(tab)
    const tabRoot = page.locator(`[data-tab-id=${JSON.stringify(tab)}]:visible`)
    const pane = page.locator(`[data-browser-overlay-tab-id=${JSON.stringify(tab)}]`)
    const webview = pane.locator('webview:visible')
    const address = pane.locator('[data-orca-browser-address-bar]')
    const nav = async (url) => {
      await address.fill(url)
      await address.press('Enter')
    }
    const readGuest = () =>
      webview.evaluate(
        (guest) =>
          guest.executeJavaScript(
            '({url: location.href, text: document.querySelector("main")?.textContent, ready: document.readyState})'
          ),
        undefined,
        { timeout: 1800 }
      )
    const document = (url, marker) =>
      until(
        () =>
          readGuest()
            .then(
              (result) =>
                result.url === url &&
                result.text === marker &&
                result.ready === 'complete' &&
                result
            )
            .catch(() => false),
        15000
      )
    const readIcon = () =>
      tabRoot.evaluate(
        (el) => {
          const img = el.querySelector('img[aria-hidden]')
          const glyph = el.querySelector('svg:first-of-type')
          return {
            src: img?.currentSrc || img?.getAttribute('src') || null,
            naturalWidth: img?.naturalWidth ?? 0,
            glyph: glyph?.getAttribute('class') ?? null
          }
        },
        undefined,
        { timeout: 1800 }
      )
    const decoded = (result, url) => result.src === url && result.naturalWidth === 32
    const observed = async (pending) => {
      try {
        return await pending
      } catch (error) {
        if (!(error instanceof Blocked)) {
          throw error
        }
        return readIcon()
      }
    }
    const image = (iconUrl) =>
      until(
        () =>
          readIcon()
            .then((result) => decoded(result, iconUrl) && result)
            .catch(() => false),
        15000
      )
    const initial = await document(`${siteA}/start`, 'M098 SITE A START 1')
    check('A 的初始真实文档与已解码图标', true, { document: initial, icon: await image(iconA) })
    await shot('01-site-a', tabRoot)

    requireFixture(
      await page.evaluate(() => !window.__m098Trace),
      'M098 fixture is already running'
    )
    observing = true
    await webview.evaluate((guest, tabId) => {
      const state = window.__store
      const strip = document.querySelector(`[data-tab-id=${CSS.escape(tabId)}]`)
      if (!strip) {
        throw new Error('Missing tab strip')
      }
      const sample = (kind, extra = {}) => {
        const { browserPagesByWorkspace, browserTabsByWorktree } = state.getState()
        const workspace = Object.values(browserTabsByWorktree)
          .flat()
          .find(({ id }) => id === tabId)
        const page = browserPagesByWorkspace[tabId]?.find(
          ({ id }) => id === workspace?.activePageId
        )
        const img = strip.querySelector('img[aria-hidden]')
        const row = {
          kind,
          favicon: page?.faviconUrl ?? null,
          img: img?.currentSrc || img?.getAttribute('src') || null,
          ...extra
        }
        window.__m098Trace.push(row)
      }
      window.__m098Trace = []
      window.__m098Sample = sample
      const unsubscribe = state.subscribe(() => sample('state'))
      const observer = new MutationObserver(() => sample('dom'))
      observer.observe(strip, { attributes: true, childList: true, subtree: true })
      const navigation = ['did-start-navigation', 'did-redirect-navigation', 'did-navigate']
      const onNavigation = (event) => {
        if (event.isMainFrame === false) {
          return
        }
        sample(event.type, { target: event.url })
      }
      for (const type of navigation) {
        guest.addEventListener(type, onNavigation)
      }
      window.__m098Unobserve = () => {
        unsubscribe()
        observer.disconnect()
        for (const type of navigation) {
          guest.removeEventListener(type, onNavigation)
        }
      }
      sample('begin')
    }, tab)
    const trace = () => page.evaluate(() => window.__m098Trace)
    const mark = (name) => page.evaluate((event) => window.__m098Sample(event), name)
    assert.equal((await trace())[0].favicon, iconA)

    step('工具栏刷新时暂停真实文档响应')
    await mark('refresh-begin')
    await pane.getByRole('button', { name: /^(Reload|刷新|重新加载)$/i }).click()
    await until(() => fixture.count('A', '/start') === 2)
    await mark('refresh-pending')
    const loadingIcon = await readIcon()
    fixture.refresh.open()
    const refreshed = await document(`${siteA}/start`, 'M098 SITE A START 2')
    const refreshedIcon = await observed(image(iconA))
    await mark('refresh-end')
    const refreshSamples = (await trace()).slice(1)
    const reloadPreservedIcon = refreshSamples.every(({ favicon }) => favicon === iconA)
    check(
      '刷新发起第二次文档请求，图标身份未清空，完成后仍为蓝色',
      reloadPreservedIcon && decoded(refreshedIcon, iconA),
      {
        document: refreshed,
        loadingIcon,
        finalIcon: refreshedIcon,
        samples: refreshSamples.length,
        timeline: refreshSamples,
        requests: fixture.count('A', '/start')
      }
    )
    await shot('02-same-reload', tabRoot)

    step('在同一页签进行站内跳转')
    const sameStart = (await trace()).length
    await mark('same-begin')
    await nav(`${siteA}/same`)
    const same = await document(`${siteA}/same`, 'M098 SITE A SAME')
    const sameIcon = await observed(image(iconA))
    await mark('same-end')
    const sameSamples = (await trace()).slice(sameStart)
    const samePreservedIcon = sameSamples.every(({ favicon }) => favicon === iconA)
    check('站内跳转保持 A 图标', samePreservedIcon && decoded(sameIcon, iconA), {
      document: same,
      icon: sameIcon,
      samples: sameSamples.length,
      timeline: sameSamples,
      requests: fixture.count('A', '/same')
    })

    step('跨站 302 后新文档仍未响应')
    const crossStart = (await trace()).length
    await mark('cross-begin')
    await nav(`${siteA}/redirect`)
    await until(() => fixture.count('A', '/redirect') === 1 && fixture.count('B', '/landing') === 1)
    let redirected = await until(async () =>
      (await trace())
        .slice(crossStart)
        .find(
          (sample) =>
            sample.kind === 'did-redirect-navigation' && sample.target === `${siteB}/landing`
        )
    )
    const pendingIcon = await readIcon()
    await mark('cross-pending')
    check(
      '收到真实跨站 302，目标未响应时已清除 A 图标',
      redirected.favicon === null && pendingIcon.src === null,
      {
        faviconAtRedirect: redirected.favicon,
        icon: pendingIcon,
        redirects: fixture.count('A', '/redirect'),
        landingRequests: fixture.count('B', '/landing')
      }
    )
    await shot('03-cross-pending', tabRoot)

    step('站点 B 已提交，先核对空图标再允许新图标发布')
    fixture.landing.open()
    const cross = await document(`${siteB}/landing`, 'M098 SITE B LANDING')
    const generic = (result) => result.src === null && result.glyph?.includes('lucide-globe')
    const fallback = await observed(
      until(() => readIcon().then((result) => generic(result) && result))
    )
    await until(() => fixture.count('B', '/announce') === 1)
    await mark('cross-document')
    check(
      '站点 B 首次显示通用图标且未冒用 A 图标',
      generic(fallback) && fixture.count('B', '/orange.svg') === 0,
      {
        document: cross,
        icon: fallback,
        iconRequests: fixture.count('B', '/orange.svg'),
        announceRequests: fixture.count('B', '/announce')
      }
    )
    await shot('04-cross-without-icon', tabRoot)

    fixture.announce.open()
    const next = await observed(image(iconB))
    await mark('cross-end')
    const crossSamples = (await trace()).slice(crossStart)
    redirected = crossSamples.find(
      (sample) => sample.kind === 'did-redirect-navigation' && sample.target === `${siteB}/landing`
    )
    assert(redirected)
    const afterRedirect = crossSamples.slice(crossSamples.indexOf(redirected))
    const oldIconRemainedAbsent = afterRedirect.every(
      ({ favicon, img }) => favicon !== iconA && img !== iconA
    )
    const iconRequests = fixture.count('B', '/orange.svg')
    check(
      '站点 B 发布并真实解码橙色新图标',
      decoded(next, iconB) && iconRequests > 0 && oldIconRemainedAbsent,
      {
        icon: next,
        iconRequests,
        samples: afterRedirect.length,
        timeline: crossSamples,
        oldIconRemainedAbsent
      }
    )
    await shot('05-cross-site-b-icon', tabRoot)
  } finally {
    await ctx.attempt('关闭两个本地夹具服务器', () => fixture.close())
    if (observing) {
      await ctx.attempt('移除站点图标监听', () =>
        page.evaluate(() => {
          try {
            window.__m098Unobserve?.()
          } finally {
            delete window.__m098Trace
            delete window.__m098Sample
            delete window.__m098Unobserve
          }
        })
      )
    }
    if (tab) {
      await ctx.attempt('关闭站点图标夹具页签', async () => {
        await page.evaluate(
          (id) => window.__store.getState().closeBrowserTab(id, { reason: 'cleanup' }),
          tab
        )
        await until(() =>
          page.evaluate(
            ({ worktree, tab }) => {
              const state = window.__store.getState()
              return (
                !state.browserTabsByWorktree[worktree]?.some(({ id }) => id === tab) &&
                !state.unifiedTabsByWorktree[worktree]?.some(({ entityId }) => entityId === tab)
              )
            },
            { worktree: before.worktree, tab }
          )
        )
      })
      await ctx.attempt('清理本轮夹具浏览历史', async () => {
        const cleared = await page.evaluate((urls) => {
          const state = window.__store.getState()
          for (const entry of state.browserUrlHistory) {
            if (urls.includes(entry.url)) {
              state.removeBrowserHistoryEntry(entry.normalizedUrl)
            }
          }
          return !window.__store
            .getState()
            .browserUrlHistory.some((entry) => urls.includes(entry.url))
        }, urls)
        check('本轮夹具历史已移除', cleared, { cleared })
      })
      await ctx.attempt('恢复工作区和活动页签', async () => {
        await page.evaluate(({ worktree, group, activeTab }) => {
          const state = window.__store.getState()
          if (state.activeWorktreeId !== worktree) {
            state.setActiveWorktree(worktree)
          }
          if (group && state.activeGroupIdByWorktree[worktree] !== group) {
            state.focusGroup(worktree, group)
          }
          const currentGroup = window.__store
            .getState()
            .groupsByWorktree[worktree]?.find(({ id }) => id === group)
          if (activeTab && currentGroup?.activeTabId !== activeTab) {
            window.__store
              .getState()
              .activateTab(activeTab, { preservePreview: true, recordFocus: false })
          }
        }, before)
        const restored = await until(
          async () => isDeepStrictEqual(await layout(page, before.worktree), before),
          4000
        ).catch(() => false)
        check('原工作区、布局和活动页签已恢复', restored, { restored })
      })
    }
  }
}
