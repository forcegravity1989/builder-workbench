import { writeFileSync, unlinkSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { isDeepStrictEqual } from 'node:util'
import { assertFixture } from './fixture.mjs'
import { requireFixture, until } from './support.mjs'

const hostSelector = '[data-orca-browser-annotation-overlay]'
const text = 'M103 persisted local annotation'
const draft = 'M103 unsaved tray-edit draft'

async function guestInspector(port, targetUrl) {
  const info = await until(async () => {
    const targets = await fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.json())
    const captured = targets.filter((t) => t.url === targetUrl)
    assert(captured.length <= 1, 'Ambiguous fixture guest')
    return captured[0]
  })
  const debug = new URL(info.webSocketDebuggerUrl)
  assert.equal(debug.origin, `ws://127.0.0.1:${port}`)
  assert(debug.pathname.startsWith('/devtools/page/'))
  const socket = new globalThis.WebSocket(debug)
  try {
    await once(socket, 'open', { signal: AbortSignal.timeout(5000) })
  } catch (error) {
    socket.close()
    throw error
  }
  const send = (method, params) =>
    new Promise((resolve, reject) => {
      const id = ++sequence
      const timer = setTimeout(() => finish(new Error(`${method} timed out`)), 5000)
      function finish(error, result) {
        clearTimeout(timer)
        socket.removeEventListener('message', reply)
        if (error) {
          reject(error)
        } else {
          resolve(result)
        }
      }
      function reply(event) {
        const message = JSON.parse(event.data)
        if (message.id === id) {
          finish(message.error && new Error(message.error.message), message.result)
        }
      }
      socket.addEventListener('message', reply)
      socket.send(JSON.stringify({ id, method, params }))
    })
  let sequence = 0
  const marker = async () => {
    const { root } = await send('DOM.getDocument', { depth: -1, pierce: true })
    const { nodeId } = await send('DOM.querySelector', {
      nodeId: root.nodeId,
      selector: hostSelector
    })
    if (!nodeId) {
      return null
    }
    const { node } = await send('DOM.describeNode', { nodeId, depth: 3, pierce: true })
    const badge = node.shadowRoots
      ?.find((shadow) => shadow.shadowRootType === 'closed')
      ?.children?.find((child) => child.nodeName === 'SPAN')
    if (!badge) {
      return null
    }
    const metadata = { indexText: badge.children?.[0]?.nodeValue }
    const geometry = await send('DOM.getBoxModel', { backendNodeId: badge.backendNodeId }).catch(
      (error) => {
        if (!error.message.includes('Could not compute box model')) {
          throw error
        }
        return null
      }
    )
    if (!geometry) {
      return { ...metadata, visible: false }
    }
    const [x, y] = geometry.model.border
    return {
      ...metadata,
      visible: true,
      x,
      y,
      width: geometry.model.width,
      height: geometry.model.height
    }
  }
  return {
    marker,
    async wheel(x, y, deltaY) {
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
      await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY })
    },
    close: () => socket.close()
  }
}

const readGuest = (web) =>
  web.evaluate((guest) =>
    guest.executeJavaScript(`(() => {
  const section = document.querySelector('#scroller');
  const target = document.querySelector('#target');
  if (document.readyState !== 'complete' || !section || !target) return null;
  const point = (element) => {
    const {x,y,width,height} = element.getBoundingClientRect();
    return {x,y,width,height};
  };
  return {
    document: document.documentElement.dataset.document,
    loaded: performance.timeOrigin,
    request: Number(document.documentElement.dataset.request),
    url: location.href, scrollTop: section.scrollTop, pageScroll: window.scrollY,
    section: point(section), target: point(target),
    awaiting: !!document.getElementById('__orca-grab-host')?.hasAttribute('data-orca-grab-awaiting')
  };
})()`)
  )

function aligned(view, badge) {
  if (!badge?.visible || !view || badge.indexText !== '1') {
    return false
  }
  const x = view.target.x + view.target.width / 2
  const y = view.target.y + view.target.height
  return Math.abs(badge.x + badge.width / 2 - x) < 2 && Math.abs(badge.y + badge.height / 2 - y) < 2
}

export async function scroll(ctx) {
  const {
    page,
    config: { port, M103: { repo, localHtml = false } = {} }
  } = ctx
  assertFixture(repo)
  const html = (
    doc,
    sequence
  ) => `<!doctype html><html data-document="${doc}" data-request="${sequence}">
      <meta charset="utf-8"><title>Annotation scroll fixture ${doc}</title>
      <style>
        body { margin: 24px; font: 16px system-ui, sans-serif; color: #222; }
        #scroller { width: 350px; height: 240px; overflow: auto; border: 2px solid #334; padding: 12px; }
        #target { margin: 24px 0 0; padding: 10px; background: #dae5f4; }
        .spacer { height: 620px; }
      </style>
      <main><h1>Fixture ${doc}</h1><a href="${localHtml ? 'B.html' : '/b'}" id="dest">Open fixture B</a>
      <section id="scroller" aria-label="Inner scroll area">
        <div style="height:86px">Inner scroll container</div>
        <p id="target">M103 element in document ${doc}</p>
        <div class="spacer"></div>
      </section></main></html>`
  let aRequests = 0
  let bRequests = 0
  const server = createServer((req, res) => {
    if (req.url !== '/a' && req.url !== '/b') {
      res.writeHead(404).end()
      return
    }
    const doc = req.url === '/a' ? 'A' : 'B'
    const sequence = doc === 'A' ? ++aRequests : ++bRequests
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' })
    res.end(html(doc, sequence))
  })
  const created = []
  try {
    if (localHtml) {
      for (const doc of ['A', 'B']) {
        const file = path.join(repo, `${doc}.html`)
        writeFileSync(file, html(doc, 1), { flag: 'wx' })
        created.push(file)
      }
    } else {
      server.listen(0, '127.0.0.1')
      await once(server, 'listening')
    }
    const [url, nextUrl] = localHtml
      ? created.map((file) => pathToFileURL(file).href)
      : ['a', 'b'].map((doc) => `http://127.0.0.1:${server.address().port}/${doc}`)
    const worktree = await page.evaluate((repo) => {
      const state = window.__store.getState()
      const normalize = (value) => value.replaceAll(String.fromCharCode(92), '/').toLowerCase()
      const active = state.worktreesByRepo[state.activeRepoId]?.find(
        ({ id }) => id === state.activeWorktreeId
      )
      return active && normalize(active.path) === normalize(repo) ? active.id : null
    }, repo)
    requireFixture(worktree, 'M103 requires the configured synthetic worktree to be active')
    const documentUrls = [url, nextUrl]
    const historyBefore = await page.evaluate(
      (urls) =>
        window.__store
          .getState()
          .browserUrlHistory.filter((entry) => urls.includes(entry.url))
          .map((entry) => entry.url),
      documentUrls
    )
    const id = await page.evaluate(
      ({ worktree, url }) => {
        const state = window.__store.getState()
        if (state.activeWorktreeId !== worktree) {
          return null
        }
        return state.createBrowserTab(worktree, url, { activate: true })?.id
      },
      { worktree, url }
    )
    assert(id)
    const overlay = page.locator(`[data-browser-overlay-tab-id="${id}"]`)
    const web = overlay.locator('webview:visible')
    const combined = overlay.getByRole('button', {
      name: /^(注释、抓取或绘制|Annotate, grab or draw)$/i
    })
    const standalone = overlay.locator('[data-browser-standalone-annotate-button]')
    const comment = page.locator('#browser-annotation-comment')
    const tray = page.locator('[data-slot=browser-annotation-tray]:visible')
    const edit = tray.locator('[data-slot=annotation-edit]')

    const notes = () =>
      page.evaluate(
        ({ id, worktree }) => {
          const state = window.__store.getState()
          const tab = state.browserTabsByWorktree[worktree]?.find((tab) => tab.id === id)
          const pageId = tab?.activePageId ?? tab?.id
          return {
            pageId,
            annotations: (state.browserAnnotationsByPageId[pageId] ?? []).map(
              ({ id, comment, intent, payload, imagePaths }) => ({
                id,
                comment,
                intent,
                url: payload.page.sanitizedUrl,
                selector: payload.target.selector,
                images: imagePaths?.length ?? 0
              })
            ),
            markers: state.browserAnnotationMarkerIdsByPageId[pageId] ?? []
          }
        },
        { id, worktree }
      )
    const clip = async () => ({
      note: await edit.locator('textarea').inputValue(),
      intent: await edit
        .locator('[data-annotation-intents] [data-state=on]')
        .getAttribute('aria-label')
    })
    let guest
    try {
      ctx.step('Select a fixture element using the annotation toolbar')
      await web.waitFor()
      const tool = (await standalone.isVisible()) ? standalone : combined
      const initial = await until(async () => {
        const view = await readGuest(web).catch(() => null)
        return view?.request === 1 && view.loaded
      })
      ctx.step('连接已加载的夹具页面')
      guest = await guestInspector(port, url)
      const starting = await readGuest(web)
      ctx.step('确认内嵌页面焦点')
      if (!(await web.evaluate((g) => g.executeJavaScript('document.hasFocus()')))) {
        await web.click({ position: { x: 12, y: 12 } })
        await until(() => web.evaluate((g) => g.executeJavaScript('document.hasFocus()')))
      }
      ctx.step('滚动内层区域并读回位置')
      const initialScroll = await until(
        async () => {
          const view = await readGuest(web)
          if (view?.scrollTop >= 25) {
            return view
          }
          await guest.wheel(starting.section.x + 100, starting.section.y + 100, 35)
          return false
        },
        10000,
        500
      )
      ctx.check(
        'Only the inner area scrolls before picking the element',
        initialScroll.pageScroll === starting.pageScroll,
        initialScroll
      )
      if (tool === standalone) {
        await standalone.click()
      } else {
        await combined.click({ button: 'right' })
        await page
          .getByRole('menuitemcheckbox', { name: /注释页面元素|Annotate page element/i })
          .click()
      }
      const awaiting = await until(async () => {
        const state = await readGuest(web)
        return state?.awaiting && state
      })
      const zoom = await web.evaluate((webview) => webview.getZoomFactor())
      await web.click({
        position: { x: (awaiting.target.x + 25) * zoom, y: (awaiting.target.y + 20) * zoom }
      })
      await comment.waitFor()
      const card = page.getByRole('dialog').filter({ has: comment })
      await comment.fill(text)
      await ctx.attempt('Paste a controlled synthetic image', async () => {
        requireFixture(false, 'Blocked: no controlled image paste fixture is available')
      })
      assert.equal(await comment.inputValue(), text)
      await card
        .locator(
          '[data-slot=toggle-group-item]:is([aria-label=Change],[aria-label=修改],[aria-label=变更])'
        )
        .click()
      await card.getByRole('button', { name: /^(Add|添加)( |$)/i }).click()
      await comment.waitFor({ state: 'hidden' })
      const toolActive = (await readGuest(web)).awaiting
      if (toolActive) {
        await tool.click()
      }
      const before = await until(async () => {
        const state = await readGuest(web)
        return state && !state.awaiting && state
      })
      const badgeBefore = await until(async () => {
        const badge = await guest.marker()
        return aligned(before, badge) && badge
      }).catch(() => guest.marker())
      const first = await until(async () => {
        const current = await notes()
        return current.annotations.length === 1 && current.markers.length === 1 && current
      }).catch(() => notes())
      ctx.check(
        'Saved note and visible marker bound to fixture A',
        aligned(before, badgeBefore) &&
          first.annotations.length === 1 &&
          first.annotations[0].comment === text &&
          first.annotations[0].url === url &&
          first.annotations[0].intent === 'change' &&
          first.annotations[0].images === 0 &&
          first.markers[0] === first.annotations[0].id,
        { before, badgeBefore, notes: first }
      )
      await ctx.shot('marker-before-inner-scroll', overlay)

      ctx.step('Scroll the inner container and check the visible marker position')
      await guest.wheel(before.section.x + 100, before.section.y + 100, 67)
      const scrolledView = await until(async () => {
        const view = await readGuest(web)
        return view.scrollTop >= before.scrollTop + 60 && view
      }).catch(() => readGuest(web))
      const scrolledBadge = await until(async () => {
        const badge = await guest.marker()
        return aligned(scrolledView, badge) && badge
      }).catch(() => guest.marker())
      ctx.check(
        'Marker moves with the selected element while the top-level document remains stationary',
        scrolledView.scrollTop >= before.scrollTop + 60 &&
          scrolledView.pageScroll === before.pageScroll &&
          aligned(before, badgeBefore) &&
          aligned(scrolledView, scrolledBadge) &&
          Math.abs(badgeBefore.y - scrolledBadge.y - (scrolledView.scrollTop - before.scrollTop)) <
            2,
        { view: scrolledView, badge: scrolledBadge }
      )
      await ctx.shot('marker-after-inner-scroll', overlay)

      ctx.step('将目标完全滚出内层容器，确认标记隐藏')
      const wheel = (delta) => guest.wheel(before.section.x + 100, before.section.y + 100, delta)
      const distance = Math.ceil(
        scrolledView.target.y + scrolledView.target.height - scrolledView.section.y + 24
      )
      requireFixture(distance > 24, '继续滚动前目标已离开内层容器')
      await wheel(distance)
      const clipped = await until(async () => {
        const view = await readGuest(web)
        const bottom = view.target.y + view.target.height
        return bottom < view.section.y && bottom > 0 && view
      })
      // An absent inspector target is not evidence that the original marker was hidden.
      const hidden = await until(async () => {
        const badge = await guest.marker()
        return badge?.visible === false && badge
      }).catch(() => guest.marker())
      const clippedNotes = await notes()
      ctx.check(
        '目标只被内层容器裁掉，原批注仍在且编号隐藏',
        clipped.pageScroll === before.pageScroll &&
          hidden?.visible === false &&
          hidden.indexText === '1' &&
          isDeepStrictEqual(clippedNotes, first),
        { view: clipped, badge: hidden, markers: clippedNotes.markers }
      )
      await ctx.shot('marker-clipped', overlay)

      ctx.step('滚回目标并核对原编号位置')
      await wheel(-distance)
      const back = await until(async () => {
        const view = await readGuest(web)
        return (
          view.target.y >= view.section.y &&
          view.target.y + view.target.height <= view.section.y + view.section.height &&
          view
        )
      })
      const reappeared = await until(async () => {
        const badge = await guest.marker()
        return aligned(back, badge) && badge
      }).catch(() => guest.marker())
      const backNotes = await notes()
      ctx.check(
        '回到可见区域后原批注编号再次对齐目标',
        back.pageScroll === before.pageScroll &&
          aligned(back, reappeared) &&
          isDeepStrictEqual(backNotes, first),
        { view: back, badge: reappeared, markers: backNotes.markers }
      )
      await ctx.shot('marker-back-in-view', overlay)

      ctx.step('Enter a draft in the saved note editor')
      if (!(await tray.isVisible())) {
        await overlay.locator('[data-browser-annotate-notes-chip]').click()
      }
      await tray.waitFor()
      const header = tray.locator('button[aria-expanded]:not([aria-haspopup])')
      if ((await header.getAttribute('aria-expanded')) === 'false') {
        await header.click()
      }
      await tray.getByRole('button', { name: /Edit annotation|编辑.*(批注|注释)/i }).click()
      await edit.locator('textarea').fill(draft)
      await edit
        .locator(
          '[data-slot=toggle-group-item]:is([aria-label=Question],[aria-label=提问],[aria-label=问题])'
        )
        .click()
      const beforeEdit = await clip()
      ctx.check(
        'The unsaved editor contains the draft text and Question intent',
        beforeEdit.note === draft && /^(Question|提问|问题)$/i.test(beforeEdit.intent ?? ''),
        beforeEdit
      )
      await ctx.shot('tray-edit-before-reload', tray)

      ctx.step('Refresh fixture A and verify persisted note, marker and unsaved edit')
      await overlay.getByRole('button', { name: /^(Reload|刷新|重新加载)$/i }).click()
      const reloaded = await until(async () => {
        const view = await readGuest(web).catch(() => null)
        return (
          view?.document === 'A' &&
          view.url === url &&
          view.loaded > initial &&
          (localHtml || view.request === 2) &&
          view
        )
      })
      const restored = await until(async () => {
        const badge = await guest.marker().catch(() => null)
        return aligned(await readGuest(web), badge) && badge
      }).catch(() => null)
      const afterEdit = await until(async () => {
        if (!(await edit.isVisible())) {
          return null
        }
        const current = await clip()
        return isDeepStrictEqual(beforeEdit, current) && current
      }).catch(async () => ((await edit.isVisible()) ? clip() : null))
      const afterNotes = await notes()
      ctx.check(
        'A real second document load keeps the same saved annotation',
        first.annotations.length === 1 &&
          isDeepStrictEqual(first.annotations, afterNotes.annotations),
        { reloaded, notes: afterNotes.annotations, initial, aRequests }
      )
      ctx.check(
        'The saved annotation marker is visible and aligned after reload',
        Boolean(restored) && isDeepStrictEqual(first.markers, afterNotes.markers),
        { reloaded, restored, markers: afterNotes.markers }
      )
      ctx.check(
        'Text and intent of the unsaved tray edit remain available after reload',
        isDeepStrictEqual(beforeEdit, afterEdit),
        { beforeEdit, afterEdit }
      )
      await ctx.shot('document-a-reload', overlay)

      ctx.step('Navigate using fixture A’s link, then check isolation on fixture B')
      const link = await web.evaluate((guest) =>
        guest.executeJavaScript(`(() => {
        const {x,y,width,height} = document.querySelector('#dest').getBoundingClientRect();
        return {x:x+width/2, y:y+height/2};
      })()`)
      )
      await web.click({ position: { x: link.x * zoom, y: link.y * zoom } })
      const switched = await until(async () => {
        const view = await readGuest(web).catch(() => null)
        return view?.document === 'B' && view
      })
      const newNotes = await until(async () => {
        const state = await notes()
        return !state.annotations.length && state
      }).catch(() => notes())
      const newBadge = await guest.marker()
      ctx.check(
        'Document B receives neither the annotation, edit draft nor marker from document A',
        switched.url === nextUrl &&
          (localHtml || bRequests === 1) &&
          !newNotes.annotations.length &&
          !newNotes.markers.length &&
          !newBadge &&
          !(await edit.isVisible()),
        {
          switched,
          bRequests,
          notes: newNotes,
          badge: newBadge,
          draftVisible: await edit.isVisible()
        }
      )
      await ctx.shot('document-b-isolated', overlay)
    } catch (error) {
      await ctx.shot('m103-interrupted', overlay)
      throw error
    } finally {
      guest?.close()
      await ctx.attempt('Close the M103 fixture tab', async () => {
        await page.evaluate(
          (id) => window.__store.getState().closeBrowserTab(id, { reason: 'cleanup' }),
          id
        )
        await until(() =>
          page.evaluate(
            ({ worktree, id }) =>
              !(window.__store.getState().browserTabsByWorktree[worktree] ?? []).some(
                (tab) => tab.id === id
              ),
            { worktree, id }
          )
        )
        await overlay.waitFor({ state: 'hidden' })
      })
      await ctx.attempt('Remove only browser history from the test documents', async () => {
        const removed = await page.evaluate(
          ({ urls, historyBefore }) => {
            const state = window.__store.getState()
            const isNew = (entry) => urls.includes(entry.url) && !historyBefore.includes(entry.url)
            for (const entry of state.browserUrlHistory.filter(isNew)) {
              state.removeBrowserHistoryEntry(entry.normalizedUrl)
            }
            return !window.__store.getState().browserUrlHistory.some(isNew)
          },
          { urls: documentUrls, historyBefore }
        )
        requireFixture(removed, 'Fixture browser history was not removed')
      })
    }
  } finally {
    for (const file of created) {
      unlinkSync(file)
    }
    if (server.listening) {
      server.closeAllConnections()
      await new Promise((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve()))
      )
    }
  }
}
