import assert from 'node:assert/strict'

export async function checkVersionVisibility({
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
}) {
  await run('M142', 'visibility', async (capture) => {
    const settle = async () => {
      await delay()
      await page.evaluate(() => {
        for (const el of document.querySelectorAll('[data-workbench-version-section] *')) {
          void getComputedStyle(el).opacity
          for (const animation of el.getAnimations()) {
            if (animation.constructor.name === 'CSSTransition') {
              animation.finish()
            }
          }
        }
      })
    }
    const help = buttons('\u7248\u672c\u5de5\u4f5c\u533a\u5e2e\u52a9')
    const create = buttons('\u65b0\u5efa\u7248\u672c')
    // Modal dialogs can exclude the sidebar from role queries while its DOM stays mounted.
    const mountedHelp = page.locator(
      '[data-workbench-version-section] button[aria-label="版本工作区帮助"]'
    )
    const read = () =>
      mountedHelp.evaluate(
        (el) => {
          const header = el.closest('[role=button][aria-expanded]')
          const wrap = el.parentElement
          const css = (e) => ({
            opacity: Number(getComputedStyle(e).opacity),
            pointer: getComputedStyle(e).pointerEvents,
            transition: getComputedStyle(e).transitionDuration,
            animations: e.getAnimations().map((a) => ({ time: a.currentTime, state: a.playState }))
          })
          return {
            actions: css(wrap),
            chevron: css(header.querySelector('span[aria-hidden=true]')),
            focus: document.activeElement?.getAttribute('aria-label'),
            activeHeader: header.contains(document.activeElement),
            sidebarHover: !!document.querySelector('[data-sidebar-content-shell]:hover'),
            focused: document.hasFocus()
          }
        },
        null,
        opts
      )
    await outside()
    await settle()
    const idle = await read()
    await mouseOver(shell, { x: 18, y: 135 })
    await settle()
    const hover = await read()
    await outside()
    await settle()
    const out = await read()
    // Start at the preceding focusable section, then navigate with Tab to the version heading.
    const focusLog = []
    for (let i = 0; i < 42; i++) {
      await page.keyboard.press('Tab')
      if ((await read()).activeHeader) {
        break
      }
      focusLog.push(
        await store(
          () =>
            document.activeElement?.getAttribute('aria-label') ??
            document.activeElement?.textContent?.slice(0, 40)
        )
      )
    }
    await settle()
    const focus = await read()
    capture({ idle, hover, out, focus, focusLog })
    assert.equal(idle.actions.opacity, 0)
    assert.equal(idle.actions.pointer, 'none')
    assert.equal(idle.chevron.opacity, 0)
    assert.equal(hover.actions.opacity, 1)
    assert.equal(hover.chevron.opacity, 1)
    assert.equal(out.actions.opacity, 0)
    assert(focus.activeHeader)
    assert.equal(focus.actions.opacity, 1)
    assert.equal(focus.chevron.opacity, 1)
    await snapshot('M142-keyboard')
    const createLabel = await create.getAttribute('aria-label', opts)
    for (let i = 0; i < 3 && (await read()).focus !== createLabel; i++) {
      await page.keyboard.press('Tab')
    }
    const createFocus = await read()
    capture({ idle, hover, out, focus, focusLog, createFocus, phase: 'activating create' })
    assert.equal(createFocus.focus, createLabel)
    await page.keyboard.press('Enter')
    capture({ idle, hover, out, focus, focusLog, createFocus, phase: 'waiting for create dialog' })
    const createDialog = page.getByRole('dialog', { name: '\u65b0\u5efa\u7248\u672c' })
    await createDialog.waitFor({ state: 'visible', ...opts })
    await outside()
    await settle()
    const creating = await read()
    const dialog = await createDialog.count()
    capture({ idle, hover, out, focus, focusLog, creating, dialog })
    assert(dialog > 0)
    assert.equal(creating.actions.opacity, 1)
    assert.equal(creating.chevron.opacity, 1)
    await snapshot('M142-create')
    await page.keyboard.press('Escape')
    await createDialog.waitFor({ state: 'hidden', ...opts })
    capture({ idle, hover, out, focus, focusLog, creating, dialog, phase: 'activating help' })
    await help.press('Enter', opts)
    capture({ idle, hover, out, focus, focusLog, creating, dialog, phase: 'waiting for help tour' })
    await page.waitForFunction(
      () => window.__store.getState().activeContextualTourId === 'workbench-versions',
      null,
      opts
    )
    await mountedHelp.evaluate((el) => el.blur(), null, opts)
    await outside()
    await settle()
    const guide = await read()
    capture({ idle, hover, out, focus, focusLog, creating, dialog, guide })
    await snapshot('M142-guide')
    assert.equal(guide.actions.opacity, 1)
    assert.equal(guide.chevron.opacity, 1)
    await page.keyboard.press('Tab')
    await settle()
    const guideTab = await read()
    await mouseOver(shell, { x: 18, y: 135 })
    await settle()
    const guideHover = await read()
    await outside()
    await settle()
    const guideOut = await read()
    const tour = await store(() => window.__store.getState().activeContextualTourId)
    capture({
      idle,
      hover,
      out,
      focus,
      focusLog,
      creating,
      dialog,
      guide,
      guideTab,
      guideHover,
      guideOut,
      tour
    })
    assert.equal(tour, 'workbench-versions')
    for (const observed of [guideTab, guideHover, guideOut]) {
      assert.equal(observed.actions.opacity, 1)
      assert.equal(observed.chevron.opacity, 1)
    }
    await page.keyboard.press('Escape')
    await settle()
  })
}
