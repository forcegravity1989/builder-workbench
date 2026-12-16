import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { requireFixture } from './support.mjs'
import { runCheck, observeSidebarHighlights } from './sidebar-check.mjs'
import { describe, longName } from './sidebar-fixture.mjs'
import { checkVersionVisibility } from './sidebar-version-visibility.mjs'

export async function checkSidebar(ctx, caseId, setup, initial, boundWorktree, fixtures, git) {
  const { page } = ctx
  const delay = () => page.waitForTimeout(450)
  const opts = { timeout: 4000 }
  const mouseOver = async (locator, position) => {
    const point = await locator.evaluate(
      (el, position) => {
        el.scrollIntoView({ block: 'nearest', inline: 'nearest' })
        const r = el.getBoundingClientRect()
        return [r.left + (position?.x ?? r.width / 2), r.top + (position?.y ?? r.height / 2)]
      },
      position,
      opts
    )
    await page.mouse.move(...point)
  }
  const openSubmenu = async (locator) => {
    await locator.focus(opts)
    await page.keyboard.press('ArrowRight')
    await delay()
  }
  const buttons = (label) =>
    page.getByRole('button', { name: label, exact: typeof label === 'string' })
  const shell = page.locator('[data-sidebar-content-shell]')
  const version = page.locator('[data-workbench-version-section]')
  const vn = buttons('v0.990 \u5c55\u5f00\u6216\u6536\u8d77')
  const verTitle = version.locator('[role=button][aria-expanded]').first()
  const controls = buttons(/\u5de5\u4f5c\u533a\u9009\u9879/)
  const reveal = buttons(/\u663e\u793a\u5f53\u524d\u9879/)
  const pinned = page
    .getByRole('button', { name: /\u5df2\u56fa\u5b9a/ })
    .filter({ has: page.getByText('\u5df2\u56fa\u5b9a', { exact: true }) })
    .first()
  const hidden = (point) => page.mouse.move(...point)
  const outside = () => hidden([1100, 95])
  const store = (cb) => page.evaluate(cb)
  const visibleRows = () =>
    store(() =>
      Array.from(document.querySelectorAll('[data-worktree-id][role=option]'))
        .map((el) => ({
          id: el.dataset.worktreeId,
          section: el.dataset.worktreeSectionKey,
          text: el.innerText,
          y: el.getBoundingClientRect().y
        }))
        .sort((a, b) => a.y - b.y)
    )
  const id = (name) =>
    setup.flatMap((p) => p.trees).find((t) => t.path.replaceAll('\\', '/').endsWith(`/${name}`))?.id
  const row = (name) => page.locator(`[role=option][data-worktree-id=${JSON.stringify(id(name))}]`)
  const beta = setup[1].id
  const alpha = setup[0].id
  const putFilter = (ids) =>
    page.evaluate((ids) => window.__store.getState().setFilterRepoIds(ids), ids)
  const putHost = (ids) =>
    page.evaluate((ids) => window.__store.getState().setVisibleWorkspaceHostIds(ids), ids)
  const putGroup = (value) =>
    page.evaluate((value) => window.__store.getState().setGroupBy(value), value)
  const setFakeHost = () =>
    store(() => {
      const current = window.__store.getState().sshTargetLabels
      window.__store.setState({
        sshTargetLabels: new Map([...current, ['synthetic-empty', 'Synthetic Empty SSH Host']])
      })
    })
  const collapse = async (el, collapsed) => {
    if ((await el.getAttribute('aria-expanded', opts)) === String(collapsed)) {
      await el.click(opts)
    }
    await delay()
  }
  const snapshot = (label) => ctx.shot(label)
  const run = (id, check, fn) =>
    id === caseId || id === 'fixture' ? runCheck(ctx, `${id} ${check}`, fn) : undefined
  const getOptions = async () => {
    const menu = page.locator('[role=menu][data-state=open]').first()
    if (!(await menu.isVisible())) {
      await controls.first().click(opts)
    }
    await menu.waitFor({ state: 'visible', ...opts })
    await delay()
    return menu
  }
  const menuReport = async (menu) => ({
    text: await menu.innerText(opts),
    labels: await menu
      .locator('[role=menuitem],[role=menuitemradio],[role=menuitemcheckbox],button')
      .allTextContents(),
    semantics: await menu
      .locator('[role=menuitem],[role=menuitemradio],[role=menuitemcheckbox],button')
      .evaluateAll((els) =>
        els.map((el) => ({
          label: el.textContent,
          role: el.getAttribute('role'),
          disabled: el.getAttribute('aria-disabled'),
          checked: el.getAttribute('aria-checked')
        }))
      )
  })
  const selectProject = async (projectName) => {
    const menu = await getOptions()
    const match = menu.getByText(projectName, { exact: true })
    if (await match.count()) {
      await match.first().click(opts)
    } else {
      await openSubmenu(menu.getByRole('menuitem', { name: /^\u9879\u76ee/ }).first())
      await page.getByText(projectName, { exact: true }).last().click(opts)
    }
    await page.keyboard.press('Escape')
    await delay()
  }

  const ready = await run('fixture', 'linked-and-bound', async (capture) => {
    const observed = {
      registered: setup,
      directBinding: boundWorktree?.workbenchVersionBinding,
      workspaceBindings: initial.worktrees.filter((w) => w.workbenchVersionBinding),
      versionLabel: await vn.count(),
      mounted: await visibleRows()
    }
    capture(observed)
    assert.equal(observed.registered.length, 3)
    assert(id('alpha-pin') && id('beta-pin') && id('alpha-bound'))
    await mouseOver(row('alpha-pin'))
    await row('alpha-pin').getByRole('button', { name: '\u56fa\u5b9a', exact: true }).click(opts)
    await mouseOver(row('beta-pin'))
    await row('beta-pin').getByRole('button', { name: '\u56fa\u5b9a', exact: true }).click(opts)
    await delay()
    await snapshot('fixture-pinned')
    assert.equal(observed.directBinding?.version, 'v0.990')
  })
  requireFixture(ready, '固定工作树与版本绑定夹具未就绪')
  await run('M036', 'narrow-foldings-rail', async (capture) => {
    const measure = async () => {
      const desc = await describe(page)
      return {
        shell: await shell.boundingBox(),
        observed: desc.rows.filter((x) =>
          /^Bots$|^.*Bots.*bot|^\u5df2\u56fa\u5b9a$|^\u7248\u672c$|^Project Alpha|^Project Beta|\u5de5\u4f5c\u533a\u9009\u9879|\u9879\u76ee\u5899/.test(
            x.label ?? x.text ?? ''
          )
        )
      }
    }
    const before = await measure()
    const handle = await page.locator('[data-sidebar-resize-handle]').first().boundingBox(opts)
    await page.mouse.move(handle.x + handle.width / 2, handle.y + 130)
    await page.mouse.down()
    await page.mouse.move(handle.x - 170, handle.y + 130, { steps: 8 })
    await page.mouse.up()
    await delay()
    const narrow = await measure()
    const truncation = await page
      .getByText(longName, { exact: true })
      .last()
      .evaluate(
        (el) => {
          const r = []
          for (let current = el; current && r.length < 5; current = current.parentElement) {
            r.push({
              text: current.innerText,
              width: current.clientWidth,
              scroll: current.scrollWidth,
              ellipsis: getComputedStyle(current).textOverflow,
              overflow: getComputedStyle(current).overflow
            })
          }
          return r
        },
        null,
        opts
      )
    const headings = narrow.observed.filter((x) =>
      /Bots.*bot|^.*Bots.*bot|^\u5df2\u56fa\u5b9a$|^\u7248\u672c$|^Project Alpha|^Project Beta/.test(
        x.label ?? x.text ?? ''
      )
    )
    const at = (regex) => headings.find((x) => regex.test(x.label ?? x.text ?? ''))?.rect[1]
    capture({ before, narrow, truncation })
    assert(narrow.shell.width < before.shell.width)
    await snapshot('M036-narrow')
    await collapse(pinned, true)
    await collapse(verTitle, true)
    const folded = [
      await pinned.getAttribute('aria-expanded'),
      await verTitle.getAttribute('aria-expanded')
    ]
    const top = buttons('\u5207\u6362\u4fa7\u8fb9\u680f')
    await top.click(opts)
    await delay()
    const closed = await store(() => window.__store.getState().sidebarOpen)
    const wall = buttons('\u9879\u76ee\u5899')
    await wall.click(opts)
    await delay()
    const wallActive = await wall.getAttribute('aria-current')
    const wallBody = (await describe(page)).text
    await snapshot('M036-project-wall')
    await buttons('\u7248\u672c\u5de5\u4f5c\u533a').click(opts)
    await delay()
    const reopened = await store(() => window.__store.getState().sidebarOpen)
    const menu = await getOptions()
    capture({
      before,
      narrow,
      truncation,
      folded,
      closed,
      reopened,
      wallActive,
      wallBody,
      options: await menuReport(menu)
    })
    assert.deepEqual(folded, ['false', 'false'])
    assert.equal(closed, false)
    assert.equal(reopened, true)
    assert(wallActive || wallBody.includes('\u9879\u76ee\u5899'))
    await page.keyboard.press('Escape')
    await collapse(pinned, false)
    await collapse(verTitle, false)
    assert(truncation.some((x) => x.overflow === 'hidden' && x.scroll > x.width))
    assert(
      at(/Bots.*bot/) < at(/^\u5df2\u56fa\u5b9a$/) &&
        at(/^\u5df2\u56fa\u5b9a$/) < at(/^\u7248\u672c$/) &&
        at(/^\u7248\u672c$/) < at(/^Project (Alpha|Beta)/)
    )
  })

  await run('M037', 'empty-groupings-options', async (capture) => {
    await setFakeHost()
    const groups = []
    await putGroup('repo')
    await putHost(['ssh:synthetic-empty'])
    await delay()
    for (const [state, next] of [
      ['repo', '\u72b6\u6001'],
      ['workspace-status', 'PR'],
      ['pr-status', '\u9879\u76ee']
    ]) {
      const rows = await visibleRows()
      const menu = await getOptions()
      const groupButton = menu.getByText(next, { exact: true }).last()
      const received = await store(() => window.__store.getState().groupBy)
      groups.push({
        expected: state,
        received,
        rows,
        options: await menuReport(menu),
        trigger: await controls.first().boundingBox()
      })
      capture(groups)
      await snapshot(`M037-${state}`)
      assert.equal(received, state)
      assert.equal(rows.length, 0)
      await groupButton.click(opts)
      await delay()
      if (await menu.isVisible()) {
        await page.keyboard.press('Escape')
      }
    }
    const menu = await getOptions()
    const sort = menu.getByRole('menuitem', { name: /^\u6392\u5e8f\u65b9\u5f0f/ })
    await openSubmenu(sort)
    await delay()
    const sortChoices = await page.getByRole('menuitemradio').allTextContents()
    capture({ groups, sortChoices })
    assert(sortChoices.length > 1)
    await page.getByRole('menuitemradio').last().click(opts)
    await delay()
    const selectedSort = await store(() => window.__store.getState().sortBy)
    await page.keyboard.press('Escape')
    await page.keyboard.press('Escape')
    await delay()
    const again = await getOptions()
    const card = again.getByRole('menuitem', { name: /^\u5361\u7247\u6837\u5f0f/ })
    capture({ groups, sortChoices, selectedSort, cardLayoutCount: await card.count() })
    await openSubmenu(card)
    await delay()
    const layouts = await page.getByRole('menuitemradio').allTextContents()
    capture({
      groups,
      sortChoices,
      selectedSort,
      layouts,
      hostAvailable: await again.getByRole('menuitem', { name: /^\u4e3b\u673a/ }).count()
    })
    assert(layouts.length > 1)
    await page.getByRole('menuitemradio').last().click(opts)
    await delay()
    await page.keyboard.press('Escape')
    await page.keyboard.press('Escape')
    await delay()
    const host = await getOptions()
    await openSubmenu(host.getByRole('menuitem', { name: /^\u4e3b\u673a/ }).first())
    await delay()
    const hostItems = page.getByRole('menuitemcheckbox')
    const hostChoices = await hostItems.allTextContents()
    await hostItems.filter({ hasText: /\u6240\u6709\u4e3b\u673a/ }).click(opts)
    await page.keyboard.press('Escape')
    await page.keyboard.press('Escape')
    await delay()
    const selectedHostIds = await store(() => window.__store.getState().visibleWorkspaceHostIds)
    capture({ groups, sortChoices, selectedSort, layouts, hostChoices, selectedHostIds })
    assert.equal(selectedHostIds, null)
  })
  if (caseId === 'M037') {
    return
  }

  await run('M038', 'project-filter-both-sections', async (capture) => {
    const before = await visibleRows()
    await selectProject(longName)
    const matching = await visibleRows()
    const filter = await store(() => window.__store.getState().filterRepoIds)
    capture({ before, matching, filter })
    assert.deepEqual(filter, [alpha])
    assert(matching.some((r) => r.id === id('alpha-pin') && /pinned/.test(r.section)))
    assert(matching.some((r) => r.id === id('alpha-normal') && !/pinned/.test(r.section)))
    assert(matching.every((r) => r.id.startsWith(`${alpha}::`)))
    await snapshot('M038-project-filter')
    const menu = await getOptions()
    await openSubmenu(menu.getByRole('menuitem', { name: /^\u9879\u76ee/ }).first())
    const clear = page.getByRole('button', { name: /\u6e05\u9664|^Clear$/ })
    await page.getByRole('menu').locator(clear).click(opts)
    const noFilter = () => window.__store.getState().filterRepoIds.length === 0
    await page.waitForFunction(noFilter, null, opts)
    await page.keyboard.press('Escape')
    await page.keyboard.press('Escape')
    await delay()
    const restored = await visibleRows()
    const restoredFilter = await store(() => window.__store.getState().filterRepoIds)
    capture({ before, matching, filter, restored, restoredFilter })
    assert.deepEqual(restoredFilter, [])
    assert(restored.some((r) => r.id === id('beta-pin') && /pinned/.test(r.section)))
    assert(restored.some((r) => r.id === id('beta-normal') && !/pinned/.test(r.section)))
    assert(restored.some((r) => r.id === id('folder-only')))
  })
  if (caseId === 'M038') {
    await putFilter([])
    await delay()
  }

  await run('M038', 'numeric-shortcuts-visible-order', async (capture) => {
    await row('alpha-normal').click(opts)
    await delay()
    const activeBeforeShortcut = await store(() => ({
      active: window.__store.getState().activeWorktreeId,
      view: window.__store.getState().activeView
    }))
    const before = await visibleRows()
    const expected = before.filter(
      (r) => r.section !== 'version:v0.990:acceptance' && r.id !== id('folder-only')
    )
    assert(expected.length >= 3)
    const observed = []
    for (let i = 0; i < 3; i++) {
      // Keep keyboard input scoped to the CDP page.
      await controls.first().focus(opts)
      await page.keyboard.press(`Control+${i + 1}`)
      await page
        .waitForFunction(
          (target) => window.__store.getState().activeWorktreeId === target,
          expected[i].id,
          opts
        )
        .catch(() => {})
      observed.push(await store(() => window.__store.getState().activeWorktreeId))
    }
    capture({ before, expected, observed, activeBeforeShortcut })
    assert.deepEqual(
      observed,
      expected.slice(0, observed.length).map((x) => x.id)
    )
  })

  await run('M039', 'actions-time-and-sleep', async (capture) => {
    const normal = row('alpha-normal')
    const details = () =>
      normal.evaluate((el) => ({
        text: el.innerText,
        sleeping: !!el.querySelector('[data-worktree-sleeping-dim]'),
        actions: Array.from(el.querySelectorAll('button,time,[title]')).map((b) => ({
          label: b.getAttribute('aria-label'),
          title: b.title,
          box: b.getBoundingClientRect().toJSON(),
          opacity: getComputedStyle(b).opacity,
          wrapOpacity: getComputedStyle(b.parentElement).opacity
        }))
      }))
    await outside()
    await delay()
    const idle = await details()
    await mouseOver(normal)
    await delay()
    const hover = await details()
    await outside()
    await normal.focus(opts)
    await delay()
    const focus = await details()
    await normal.click({ button: 'right', ...opts })
    const ctx = await page.getByRole('menu').first().innerText(opts)
    capture({ idle, hover, focus, ctx })
    await snapshot('M039-context')
    await page.keyboard.press('Escape')
    await normal.click(opts)
    const activeBefore = await store(() => window.__store.getState().activeWorktreeId)
    assert.equal(activeBefore, id('alpha-normal'))
    const terminalTabId = await page.evaluate(
      (worktreeId) =>
        window.__store.getState().createTab(worktreeId, undefined, undefined, { activate: true })
          .id,
      activeBefore
    )
    const pty = await page.waitForFunction(
      (tabId) => window.__store.getState().ptyIdsByTabId[tabId]?.[0],
      terminalTabId,
      opts
    )
    const ptyId = await pty.jsonValue()
    const dim = normal.locator('[data-worktree-sleeping-dim]')
    await dim.waitFor({ state: 'hidden', ...opts })
    const awake = await details()
    capture({ idle, hover, focus, ctx, activeBefore, terminalTabId, ptyId, awake })
    await mouseOver(normal)
    await normal.getByRole('button', { name: '\u4f11\u7720', exact: true }).click(opts)
    await dim.waitFor({ state: 'visible', ...opts })
    const sleeping = await details()
    const gitList = git(fixtures[0].root, 'worktree', 'list', '--porcelain')
    const tree = fixtures[0].trees.find((x) => x.name === 'alpha-normal').path
    const retained = existsSync(path.join(tree, '.git'))
    await row('alpha').click({ button: 'right', ...opts })
    const protectedMenu = await menuReport(page.getByRole('menu').first())
    capture({
      idle,
      hover,
      focus,
      ctx,
      activeBefore,
      terminalTabId,
      ptyId,
      awake,
      sleeping,
      retained,
      gitList,
      protectedMenu
    })
    await snapshot('M039-protected')
    await page.keyboard.press('Escape')
    assert.equal(activeBefore, id('alpha-normal'))
    assert(!awake.sleeping && sleeping.sleeping)
    assert(retained && gitList.replaceAll('\\', '/').includes(tree.replaceAll('\\', '/')))
    assert(
      hover.actions.some((x) => x.label === '\u56fa\u5b9a') &&
        hover.actions.some((x) => x.label === '\u4f11\u7720')
    )
    assert(ctx.includes('\u56fa\u5b9a') && ctx.includes('\u4f11\u7720'))
    assert(
      protectedMenu.semantics.some(
        (x) => x.label?.trim() === '\u5220\u9664\u5de5\u4f5c\u6811' && x.disabled === 'true'
      )
    )
  })

  await run('M040', 'pinned-collapsed-version-and-prompt', async (capture) => {
    await store(observeSidebarHighlights)
    const now = async (name) =>
      page.evaluate(
        (worktree) => window.__sidebarHighlightSamples.filter((x) => x.id === worktree),
        id(name)
      )
    const active = () =>
      store(() => ({
        id: window.__store.getState().activeWorktreeId,
        filter: window.__store.getState().filterRepoIds
      }))
    const waitForHighlight = (name) =>
      page
        .waitForFunction(
          (worktree) =>
            window.__sidebarHighlightSamples.some(
              (sample) => sample.id === worktree && sample.to === 'true'
            ),
          id(name),
          opts
        )
        .catch(() => {})
    const resetHighlightSamples = () =>
      store(() => {
        window.__sidebarHighlightSamples.length = 0
      })
    await collapse(pinned, false)
    await row('alpha-pin').click(opts)
    await delay()
    await collapse(pinned, true)
    const hiddenPinned = await row('alpha-pin').count()
    await resetHighlightSamples()
    await reveal.press('Enter', opts)
    await waitForHighlight('alpha-pin')
    const pinnedResult = {
      hiddenPinned,
      active: await active(),
      expanded: await pinned.getAttribute('aria-expanded', opts),
      highlight: await now('alpha-pin')
    }
    capture({ pinnedResult })
    await snapshot('M040-pinned')
    await collapse(verTitle, false)
    await collapse(vn, false)
    await row('alpha-bound').click(opts)
    await delay()
    await collapse(vn, true)
    const hiddenBound = await row('alpha-bound').count()
    await resetHighlightSamples()
    await reveal.press('Enter', opts)
    await waitForHighlight('alpha-bound')
    const boundResult = {
      hiddenBound,
      active: await active(),
      expanded: await vn.getAttribute('aria-expanded', opts),
      highlight: await now('alpha-bound')
    }
    capture({ pinnedResult, boundResult })
    await snapshot('M040-bound')
    await putFilter([beta])
    await delay()
    const pre = await active()
    await reveal.click(opts)
    const dialog = page.getByRole('alertdialog').or(page.getByRole('dialog')).first()
    const prompt = await dialog.innerText(opts)
    const during = await active()
    capture({ pinnedResult, boundResult, pre, during, prompt })
    await snapshot('M040-filter-prompt')
    const cancel = dialog.getByRole('button', { name: /\u4fdd\u7559|Keep filters/ })
    await cancel.press('Enter', opts)
    await delay()
    const afterCancel = await active()
    await resetHighlightSamples()
    await reveal.press('Enter', opts)
    await dialog.getByRole('button', { name: /\u8c03\u6574|Adjust/ }).press('Enter', opts)
    await delay()
    const afterConfirm = await active()
    capture({
      pinnedResult,
      boundResult,
      pre,
      during,
      prompt,
      afterCancel,
      afterConfirm,
      confirmedHighlight: await now('alpha-bound')
    })
    assert.equal(pinnedResult.hiddenPinned, 0)
    assert.equal(pinnedResult.expanded, 'true')
    assert(pinnedResult.highlight.some((sample) => sample.to === 'true'))
    assert.equal(boundResult.hiddenBound, 0)
    assert.equal(boundResult.expanded, 'true')
    assert(boundResult.highlight.some((sample) => sample.to === 'true'))
    assert.deepEqual(pre, during)
    assert.deepEqual(pre, afterCancel)
    assert(afterConfirm.filter.includes(alpha) || afterConfirm.filter.length === 0)
  })
  if (caseId === 'M142') {
    await checkVersionVisibility({
      page,
      delay,
      buttons,
      outside,
      mouseOver,
      shell,
      store,
      snapshot,
      opts,
      run
    })
  }
}
