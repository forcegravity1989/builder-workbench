import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import path from 'node:path'
import { runHelp, showWall, skipOnboarding, until } from './help-group-shell.mjs'

const rectangle = async (locator) =>
  locator.evaluate((node) => {
    const rect = node.getBoundingClientRect().toJSON()
    let scroller = node.parentElement
    while (scroller && !/(auto|scroll)/.test(getComputedStyle(scroller).overflowY)) {
      scroller = scroller.parentElement
    }
    const bounds = scroller?.getBoundingClientRect().toJSON()
    const inside =
      rect.width > 0 &&
      rect.height > 0 &&
      rect.top >= Math.max(bounds?.top ?? 0, 0) &&
      rect.bottom <= Math.min(bounds?.bottom ?? innerHeight, innerHeight)
    return {
      rect,
      inside,
      bounds,
      scrollTop: scroller?.scrollTop ?? null,
      placement: node.getAttribute('data-placement')
    }
  })

async function alignedTip(guide, target) {
  if (!(await guide.isVisible())) {
    return false
  }
  const panel = await rectangle(guide)
  if (!panel.placement) {
    return false
  }
  const arrow = guide.locator(':scope > svg').first()
  if (!(await arrow.isVisible())) {
    return false
  }
  const tip = (await rectangle(arrow)).rect
  const anchor = (await rectangle(target)).rect
  const x = tip.x + tip.width / 2
  const y = tip.y + tip.height / 2
  const insideX = x >= anchor.left - 4 && x <= anchor.right + 4
  const insideY = y >= anchor.top - 4 && y <= anchor.bottom + 4
  const facing = {
    top: insideX && Math.abs(y - anchor.top) <= 24,
    bottom: insideX && Math.abs(y - anchor.bottom) <= 24,
    left: insideY && Math.abs(x - anchor.left) <= 24,
    right: insideY && Math.abs(x - anchor.right) <= 24
  }[panel.placement]
  return facing ? { panel, tip, anchor } : false
}

export const guidedSurfaces = (ctx) =>
  runHelp(ctx, 'M157', async ({ page, out, shot, record, setStep }) => {
    await skipOnboarding(page)
    const fixture = path.join(out, 'm157-tour-fixture')
    mkdirSync(fixture)
    const git = (...args) => execFileSync('git', ['-C', fixture, ...args], { encoding: 'utf8' })
    const changed = 'review-target.txt'
    git('init', '-b', 'main')
    writeFileSync(path.join(fixture, changed), 'before\n')
    git('add', '.')
    git(
      '-c',
      'user.name=Workbench Test',
      '-c',
      'user.email=workbench-test@example.invalid',
      'commit',
      '-m',
      'Fixture'
    )
    writeFileSync(path.join(fixture, changed), 'after\n')
    assert.match(git('status', '--porcelain'), / M review-target.txt/)
    await page.evaluate((repo) => window.__store.getState().addRepoPath(repo), fixture)
    const wall = await showWall(page)
    const card = wall
      .locator('article')
      .filter({ has: page.getByRole('button', { name: 'm157-tour-fixture', exact: true }) })
    const repoId = await card.getAttribute('data-workbench-project-id')
    await card.getByRole('button', { name: 'm157-tour-fixture', exact: true }).click()
    const worktree = await until(() =>
      page.evaluate((id) => {
        const value = window.__store.getState().activeWorktreeId
        return value?.startsWith(`${id}::`) ? value : false
      }, repoId)
    )
    const failures = []
    const body = page.locator('body')
    const capture = (name) =>
      shot(body, name).catch((error) => record(`${name} screenshot error`, error.message))
    const panel = (id) => page.locator(`[data-contextual-tour-panel="${id}"]`)
    const target = (id) => page.locator(`[data-contextual-tour-target="${id}"]`)
    const dismiss = async (guide) => {
      if (!(await guide.isVisible())) {
        return
      }
      await guide.locator('[data-contextual-tour-dismiss]').click()
      await guide.waitFor({ state: 'hidden' })
    }
    const phase = async (name, check) => {
      setStep(name)
      try {
        await check()
      } catch (error) {
        failures.push(name)
        record(`${name} error`, {
          message: error.message,
          view: await page.evaluate(() => window.__store.getState().activeView)
        })
        await shot(body, `failure-${failures.length}`).catch(() => {})
      } finally {
        await dismiss(
          page.locator('[data-contextual-tour-panel]').filter({ visible: true }).last()
        ).catch(() => {})
      }
    }
    await phase('Browser annotation and pane focus', async () => {
      const requests = new Set()
      const panes = []
      const server = createServer((request, response) => {
        const label =
          request.url === '/left' ? 'LEFT M157' : request.url === '/right' ? 'RIGHT M157' : null
        if (!label) {
          return response.writeHead(404).end()
        }
        requests.add(request.url)
        response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
        response.end(`<title>${label}</title><h1 id="marker">${label}</h1>`)
      })
      await new Promise((resolve, reject) =>
        server.once('error', reject).listen(0, '127.0.0.1', resolve)
      )
      try {
        const urls = ['left', 'right'].map(
          (side) => `http://127.0.0.1:${server.address().port}/${side}`
        )
        const browser = (item) => page.locator(`[data-browser-page-pane-id="${item.id}"]`)
        const mount = async (side, sourceGroupId) => {
          const url = urls[side]
          const title = side === 0 ? 'LEFT M157' : 'RIGHT M157'
          const item = await page.evaluate(
            ({ worktreeId, url, sourceGroupId, title }) => {
              const { getState } = window.__store
              const split = sourceGroupId ? { sourceGroupId, splitDirection: 'right' } : undefined
              const tab = getState().createBrowserTab(worktreeId, url, { activate: true, split })
              return {
                id: tab.activePageId,
                tabId: tab.id,
                group: getState().activeGroupIdByWorktree[worktreeId],
                title,
                url
              }
            },
            { worktreeId: worktree, url, sourceGroupId, title }
          )
          panes.push(item)
          const guest = page.locator(`[data-browser-overlay-tab-id="${item.tabId}"] webview`)
          try {
            await browser(item).waitFor({ timeout: 15000 })
            await guest.waitFor({ timeout: 15000 })
            const actual = await until(
              () =>
                guest
                  .evaluate((node) =>
                    node.executeJavaScript('document.querySelector("#marker")?.textContent ?? null')
                  )
                  .catch(() => null),
              12000
            )
            assert.equal(actual, title)
            record('Loaded fixture', { item, actual })
          } catch (error) {
            record(
              'Mounted browser diagnostics',
              await page.evaluate(() =>
                Array.from(document.querySelectorAll('webview')).map((node) => ({
                  src: node.getAttribute('src'),
                  pane: node
                    .closest('[data-browser-page-pane-id]')
                    ?.getAttribute('data-browser-page-pane-id'),
                  workspace: node
                    .closest('[data-browser-overlay-tab-id]')
                    ?.getAttribute('data-browser-overlay-tab-id')
                }))
              )
            )
            throw error
          }
          return item
        }
        const left = await mount(0)
        const right = await mount(1, left.group)
        assert.notEqual(left.group, right.group)
        record('Both split browser groups', panes)
        const active = () =>
          page.evaluate((id) => window.__store.getState().activeGroupIdByWorktree[id], worktree)
        const focus = async (item) => {
          const strip = page.locator(`[data-tab-group-strip-id="${item.group}"]`)
          await strip.getByText(item.title, { exact: true }).click()
          await until(async () => (await active()) === item.group)
        }
        const guide = panel('browser')
        const anchor = target('browser-annotation-control')
        const collect = async (item, name) => {
          await guide.waitFor()
          await anchor.waitFor()
          await until(async () => Boolean(await guide.getAttribute('data-placement')))
          assert.equal(await anchor.count(), 1)
          assert.equal(
            await anchor.evaluate((node) =>
              node.closest('[data-browser-page-pane-id]')?.getAttribute('data-browser-page-pane-id')
            ),
            item.id
          )
          assert.equal(await active(), item.group)
          const position = await until(() => alignedTip(guide, anchor), 4500)
          const actual = {
            pane: item,
            title: await guide.getAttribute('aria-label'),
            target: await rectangle(anchor),
            position
          }
          assert.ok(actual.target.inside)
          record(name, actual)
          await capture(name)
        }
        assert.deepEqual([...requests].sort(), ['/left', '/right'])
        await focus(panes[0])
        await browser(panes[0]).getByRole('button', { name: '浏览器帮助', exact: true }).click()
        await collect(panes[0], '01-left-browser-help')
        await focus(panes[1])
        const owner = await anchor
          .evaluate((node) =>
            node.closest('[data-browser-page-pane-id]')?.getAttribute('data-browser-page-pane-id')
          )
          .catch(() => null)
        record('Switched while tour open', {
          activeGroup: await active(),
          tourVisible: await guide.isVisible(),
          owner
        })
        const tracking = await until(async () => {
          if (!(await guide.isVisible())) {
            return 'dismissed on pane switch'
          }
          return (await alignedTip(guide, anchor)) || false
        }, 3200).catch(async () => ({
          alignment: 'did not settle',
          panel: await rectangle(guide),
          target: await rectangle(anchor)
        }))
        record('Browser guide after pane switch settled', tracking)
        if (tracking === 'dismissed on pane switch' || tracking.alignment) {
          await dismiss(guide)
          await browser(panes[1]).getByRole('button', { name: '浏览器帮助', exact: true }).click()
        }
        await collect(panes[1], '02-right-browser-help')
        assert.ok(!tracking.alignment, 'Browser guide did not follow the focused pane while open')
      } finally {
        record('Fixture page requests', [...requests])
        await page.evaluate(
          (tabIds) => {
            const state = window.__store.getState()
            for (const id of tabIds) {
              state.closeBrowserTab(id, { reason: 'cleanup' })
            }
          },
          panes.map((item) => item.tabId)
        )
        server.closeAllConnections()
        await new Promise((resolve) => server.close(resolve))
      }
    })

    await phase('Source control change and help', async () => {
      const entry = page.getByTestId('source-control-entry').filter({ hasText: changed })
      if (!(await entry.isVisible())) {
        await page.getByRole('button', { name: /^(源代码控制|Source Control)(\s|$)/ }).click()
      }
      await entry.waitFor()
      const guide = panel('workbench-source-control')
      await page.getByRole('button', { name: '源代码管理帮助', exact: true }).click()
      await guide.waitFor()
      const filter = target('workbench-source-control-filter')
      assert.ok((await rectangle(filter)).inside)
      record('Source control guide filter', {
        title: await guide.getAttribute('aria-label'),
        target: await rectangle(filter),
        panel: await rectangle(guide)
      })
      await capture('03-source-control-guide-start')
      await guide.getByRole('button', { name: /^下一步$|^Next$/i }).click()
      await guide.getByRole('heading', { name: '打开文件差异' }).waitFor()
      const geometry = await rectangle(entry)
      assert.ok(geometry.inside)
      assert.equal(await page.getByTestId('source-control-entry').count(), 1)
      const position = await until(() => alignedTip(guide, entry), 4500)
      record('Source control guided change', {
        title: await guide.getAttribute('aria-label'),
        entry: await entry.innerText(),
        target: geometry,
        position
      })
      await capture('04-source-control-guided-change')
    })
    await phase('Scoreboard scroll and title', async () => {
      await page.setViewportSize({ width: 1280, height: 410 })
      await showWall(page)
      await card.getByRole('button', { name: '项目总览', exact: true }).click()
      const title = target('workbench-scoreboard-title')
      await title.waitFor({ timeout: 20000 })
      const scroller = title.locator('xpath=ancestor::*[contains(@class,"wb-overview")][1]')
      const before = await rectangle(title)
      await page.getByRole('button', { name: '项目总览帮助', exact: true }).click()
      await page.getByRole('menuitem', { name: /记分牌引导|Scoreboard guide/ }).click()
      const guide = panel('workbench-scoreboard')
      await guide.waitFor({ timeout: 15000 })
      const after = await until(async () => {
        const current = await rectangle(title)
        return current.inside ? current : false
      })
      assert.ok(
        !before.inside && after.inside && after.scrollTop > before.scrollTop,
        'Scoreboard heading did not scroll into the visible area'
      )
      const position = await until(() => alignedTip(guide, title), 4500)
      record('Scoreboard title before and after replay', {
        title: await title.innerText(),
        guide: await guide.getAttribute('aria-label'),
        before,
        after,
        scrollerClass: await scroller.getAttribute('class'),
        position
      })
      await capture('05-scoreboard-guided-title')
    })
    return failures.length ? `部分验证：${failures.join(', ')}` : '通过'
  })
