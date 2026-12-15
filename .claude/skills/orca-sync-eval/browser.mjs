import { execFileSync } from 'node:child_process'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { setTimeout as wait } from 'node:timers/promises'
import { clicks, openSettings, requireFixture, until } from './support.mjs'

async function layout(page) {
  return page.evaluate(() => {
    const s = window.__store.getState()
    const w = s.activeWorktreeId
    return {
      w,
      source: s.activeGroupIdByWorktree[w],
      groups: s.groupsByWorktree[w],
      layout: s.layoutByWorktree[w],
      tabs: (s.browserTabsByWorktree[w] || []).map((tab) => {
        const unified = s.unifiedTabsByWorktree[w].find(
          (t) => t.contentType === 'browser' && t.entityId === tab.id
        )
        return {
          id: tab.id,
          group: unified?.groupId,
          active: !!unified && s.groupsByWorktree[w].some((g) => g.activeTabId === unified.id),
          title: tab.title,
          url: tab.url
        }
      })
    }
  })
}
async function closeTab(page, id) {
  await page.evaluate((value) => window.__store.getState().closeBrowserTab(value), id)
  await until(async () => !(await layout(page)).tabs.some((t) => t.id === id))
}
async function side(page, enabled) {
  await openSettings(page, 'browser')
  const toggle = page.getByRole('switch', {
    name: /在新标签页打开链接与预览|Open links and previews in a side tab/i
  })
  await toggle.waitFor()
  if (((await toggle.getAttribute('aria-checked')) === 'true') !== enabled) {
    await toggle.click()
  }
  await until(() =>
    page.evaluate(
      (value) =>
        (window.__store.getState().settings.openLinksAndPreviewsInSideTab === true) === value,
      enabled
    )
  )
  await page.evaluate(() => window.__store.getState().closeSettingsPage())
}
async function openEntry(page, c, key) {
  if (key === '编辑器') {
    await page.getByRole('button', { name: /^(预览|Preview)$/ }).click()
  }
  if (key === '文件树') {
    await page
      .locator('[data-file-explorer-row]')
      .getByText(c.tree, { exact: true })
      .click({ button: 'right' })
    await page.getByRole('menuitem', { name: /在 .*浏览器中打开|Open in Orca Browser/i }).click()
  }
  if (key === '常用链接') {
    await page
      .locator(c.quickTrigger || 'button[aria-label*="Quick Links"],button[aria-label*="常用链接"]')
      .click()
    await page.getByText(c.quick, { exact: true }).click()
  }
  if (key === '验收报告') {
    await clicks(page, c.reportPath)
    await page.getByTitle('打开本版验收证据报告', { exact: true }).click()
  }
}

export async function browserPlacement(ctx, c) {
  const { page } = ctx
  const markers = { 编辑器: c.editor, 文件树: c.tree, 常用链接: c.url, 验收报告: c.report }
  requireFixture(
    c.quick &&
      c.content &&
      Object.keys(markers).every((key) => c.content[key]) &&
      Object.values(markers).every(Boolean),
    '缺少四个测试入口'
  )
  const initial = await layout(page)
  requireFixture(
    initial.w && initial.groups.length === 1 && !initial.tabs.length,
    '需要单组 HTML 源码页且无浏览器页签'
  )
  const previous = await page.evaluate(
    () => !!window.__store.getState().settings.openLinksAndPreviewsInSideTab
  )
  try {
    for (const mode of ['关闭', '新右组', '复用右邻']) {
      ctx.step(`设置侧边打开 · ${mode}`)
      await side(page, mode !== '关闭')
      const neighbor =
        mode === '复用右邻'
          ? await page.evaluate((sourceGroupId) => {
              const s = window.__store.getState()
              return s.createBrowserTab(s.activeWorktreeId, 'about:blank', {
                activate: false,
                split: { sourceGroupId, splitDirection: 'right', activate: false }
              })?.id
            }, initial.source)
          : null
      try {
        for (const [key, marker] of Object.entries(markers)) {
          const label = `${key} · ${mode}`
          ctx.step(label)
          await page.evaluate(
            ({ w, source }) => window.__store.getState().focusGroup(w, source),
            initial
          )
          const before = await layout(page)
          requireFixture(
            before.w === initial.w &&
              before.source === initial.source &&
              before.groups.length === (mode === '复用右邻' ? 2 : 1),
            '源组或右邻初态不符'
          )
          await ctx.attempt(
            label,
            async () => {
              await openEntry(page, c, key)
              const after = await until(async () => {
                const state = await layout(page)
                return (
                  state.tabs.some(
                    (t) =>
                      t.id !== neighbor &&
                      t.group &&
                      (t.title?.includes(marker) || t.url?.includes(marker))
                  ) && state
                )
              })
              const tab = after.tabs.find((t) => t.id !== neighbor)
              const right = after.layout.second?.groupId
              const correct =
                mode === '关闭'
                  ? after.groups.length === 1 && tab.group === before.source
                  : after.groups.length === 2 &&
                    after.layout.direction === 'horizontal' &&
                    after.layout.first.groupId === before.source &&
                    right === tab.group &&
                    (mode !== '复用右邻' || right === before.layout.second?.groupId)
              const web = page.locator(`[data-browser-overlay-tab-id="${tab.id}"] webview:visible`)
              await until(async () =>
                web
                  .evaluate(async (w, text) => {
                    const body = await w.executeJavaScript(
                      "document.readyState==='complete' && document.body.innerText"
                    )
                    return typeof body === 'string' && body.includes(text)
                  }, c.content[key])
                  .catch(() => false)
              )
              ctx.check(
                label,
                after.w === initial.w &&
                  after.tabs.length === before.tabs.length + 1 &&
                  tab.active &&
                  correct,
                {
                  before: before.groups.length,
                  after: after.groups.length,
                  active: tab.active,
                  position:
                    tab.group === before.source ? '原组' : right === tab.group ? '右邻' : '其他'
                }
              )
              await ctx.shot(label)
            },
            true
          )
          const current = await layout(page)
          requireFixture(current.w === initial.w, '当前工作树已切换，停止并检查测试页签')
          for (const added of current.tabs.filter(
            (tab) => !before.tabs.some((t) => t.id === tab.id)
          )) {
            await closeTab(page, added.id)
          }
          await until(async () => {
            const state = await layout(page)
            return (
              state.w === initial.w &&
              state.groups.length === before.groups.length &&
              state.tabs.length === before.tabs.length
            )
          })
        }
      } finally {
        if (neighbor) {
          await ctx.attempt('关闭右邻测试页', () => closeTab(page, neighbor))
        }
      }
    }
  } finally {
    await ctx.attempt('恢复侧边设置', () => side(page, previous))
  }
}

// CDP dispatch to the renderer alone can miss Electron guest shortcuts.
function sendKey(ctx, key) {
  const pid = ctx.host.pid
  requireFixture(
    process.platform === 'win32' && Number.isInteger(pid),
    '需要 Windows 和已确认的前台 PID'
  )
  const output = execFileSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      [
        '$ErrorActionPreference="Stop"',
        'Add-Type -AssemblyName System.Windows.Forms',
        'Add-Type -Name Native -Namespace Eval -MemberDefinition \'[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern System.IntPtr GetForegroundWindow(); [System.Runtime.InteropServices.DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(System.IntPtr h, out uint p);\'',
        '[uint32]$owner=0',
        '$null=[Eval.Native]::GetWindowThreadProcessId([Eval.Native]::GetForegroundWindow(),[ref]$owner)',
        'Write-Output $owner',
        `if($owner -ne ${pid}){exit 0}`,
        `[Windows.Forms.SendKeys]::SendWait("${key === 'Ctrl+R' ? '^r' : '{F5}'}")`,
        '$null=[Eval.Native]::GetWindowThreadProcessId([Eval.Native]::GetForegroundWindow(),[ref]$owner)',
        'Write-Output $owner'
      ].join(';')
    ],
    { timeout: 15000, windowsHide: true, stdio: 'pipe', encoding: 'utf8' }
  )
  const [before, after] = output.trim().split(/\s+/).map(Number)
  ctx.event(`按键 ${key}`, { expected: pid, before, after })
  requireFixture(before === pid && after === pid, '按键前后前台进程与被测实例不一致')
}
export async function refresh(ctx) {
  const { page } = ctx
  let n = 0
  const server = createServer((req, res) => {
    if (req.url !== '/probe') {
      return res.writeHead(204).end()
    }
    res.writeHead(200, { 'Content-Type': 'text/html', 'Cache-Control': 'no-store' })
    res.end(`<title>Probe</title><body style="height:95vh;font-size:40px">Probe ${++n}</body>`)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const url = `http://127.0.0.1:${server.address().port}/probe`
  let tab
  try {
    await page.bringToFront()
    ctx.step('打开无缓存页面并点击刷新作正控')
    tab = await page.evaluate((u) => {
      const s = window.__store.getState()
      return s.createBrowserTab(s.activeWorktreeId, u, { activate: true })?.id
    }, url)
    requireFixture(tab, '缺少活动工作区')
    const pane = page.locator(`[data-browser-overlay-tab-id="${tab}"]`)
    const web = pane.locator('webview:visible')
    const read = () => web.evaluate((w) => w.executeJavaScript('document.body.innerText.trim()'))
    const origin = await page.evaluate(() => performance.timeOrigin)
    await until(async () => n === 1 && (await read()) === 'Probe 1')
    await pane.getByRole('button', { name: /^(刷新|重新加载|Reload)$/i }).click()
    await until(async () => n === 2 && (await read()) === 'Probe 2')
    ctx.check('按钮刷新正控', true, { before: 1, after: n })
    await ctx.shot('按钮刷新')
    for (const key of ['Ctrl+R', 'F5']) {
      await ctx.attempt(key, async () => {
        await page.bringToFront()
        ctx.step(`网页正文 · ${key}`)
        await web.click()
        const before = n
        requireFixture(
          await web.evaluate((w) => w.executeJavaScript('document.hasFocus()')),
          '未获得网页焦点'
        )
        sendKey(ctx, key)
        await wait(1800)
        const body = await read()
        const shell = await page.evaluate(() => performance.timeOrigin)
        ctx.check(key, n === before + 1 && body === `Probe ${n}` && shell === origin, {
          before,
          after: n,
          body,
          sameShell: shell === origin
        })
        await ctx.shot(key)
      })
    }
    await page.bringToFront()
    ctx.step('编辑地址时按 F5')
    const address = pane.locator('[data-orca-browser-address-bar]')
    const before = n
    await address.click()
    await address.fill(`${url}-draft`)
    requireFixture(await address.evaluate((el) => el === document.activeElement), '地址栏未获焦点')
    const observed = await address.evaluateHandle((el) => {
      const data = { seen: false }
      el.addEventListener(
        'keydown',
        (event) => {
          data.seen = event.isTrusted && event.key === 'F5'
        },
        { once: true, capture: true }
      )
      return data
    })
    sendKey(ctx, 'F5')
    await wait(1800)
    const preserved =
      (await address.inputValue()) === `${url}-draft` &&
      (await address.evaluate((e) => document.activeElement === e))
    const delivered = await observed.evaluate((data) => data.seen)
    await observed.dispose()
    requireFixture(
      delivered || !preserved || n !== before,
      '未观察到地址栏收到 F5，无法判断输入是否保持'
    )
    ctx.check(
      '地址栏 F5',
      preserved && n === before && (await page.evaluate(() => performance.timeOrigin)) === origin,
      { preserved, delivered, before, after: n }
    )
    await ctx.shot('地址栏 F5')
  } finally {
    server.close()
    if (tab) {
      await ctx.attempt('关闭测试页', () => closeTab(page, tab))
    }
  }
}
