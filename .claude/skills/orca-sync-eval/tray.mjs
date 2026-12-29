import { isDeepStrictEqual } from 'node:util'
import { withAnnotation } from './annotate.mjs'
import { requireFixture, until } from './support.mjs'

export const trayDraft = (ctx) => withAnnotation(ctx, checkDraft)

async function checkDraft(ctx, { overlay, comment, card }) {
  await comment.fill('M148 local unsent note')
  await card
    .locator(
      '[data-slot=toggle-group-item]:is([aria-label=Change],[aria-label=修改],[aria-label=变更])'
    )
    .click()
  await card.getByRole('button', { name: /^(Add|添加)( |$)/i }).click()
  await comment.waitFor({ state: 'hidden' })
  const web = overlay.locator('webview:visible')
  const tool = overlay.locator('[data-browser-standalone-annotate-button]')
  const armed = () =>
    web.evaluate((guest) =>
      guest.executeJavaScript(
        "!!document.getElementById('__orca-grab-host')?.hasAttribute('data-orca-grab-awaiting')"
      )
    )
  if (await armed()) {
    await tool.click()
  }
  await until(async () => !(await armed()))
  const pageId = await overlay
    .locator('[data-browser-page-pane-id]:visible')
    .getAttribute('data-browser-page-pane-id')
  requireFixture(pageId, '未取得测试网页标识')
  ctx.step('打开托盘、编辑本地未发送批注')
  const tray = overlay.locator('[data-slot=browser-annotation-tray]:visible')
  if (!(await tray.isVisible())) {
    await overlay.locator('[data-browser-annotate-notes-chip]').click()
  }
  await tray.waitFor()
  const header = tray.locator('button[aria-expanded]:not([aria-haspopup])')
  if ((await header.getAttribute('aria-expanded')) === 'false') {
    await header.click()
  }
  await tray.getByRole('button', { name: /Edit annotation|编辑.*(批注|注释)/i }).click()
  const editor = tray.locator('[data-slot=annotation-edit]')
  const textarea = editor.locator('textarea')
  await textarea.fill('M148 unsaved edit across collapse')
  await editor
    .locator(
      '[data-slot=toggle-group-item]:is([aria-label=Question],[aria-label=提问],[aria-label=问题])'
    )
    .click()
  const read = async () => ({
    ids: await ctx.page.evaluate(
      (id) =>
        (window.__store.getState().browserAnnotationsByPageId[id] ?? []).map((item) => item.id),
      pageId
    ),
    text: await textarea.inputValue(),
    intent: await editor
      .locator('[data-annotation-intents] [data-state=on]')
      .getAttribute('aria-label')
  })
  const before = await read()
  const openBox = await tray.boundingBox()
  const editBox = await editor.boundingBox()
  requireFixture(
    openBox &&
      editBox &&
      before.ids.length === 1 &&
      before.text === 'M148 unsaved edit across collapse' &&
      /Question|提问|问题/i.test(before.intent),
    '未建立可见的未保存草稿和问题意图'
  )
  await ctx.shot('expanded-before', tray)
  ctx.step('点击托盘标题收起，并核对网页避让')
  await header.click()
  await editor.waitFor({ state: 'hidden' })
  const closedBox = await tray.boundingBox()
  const collapsed = await header.getAttribute('aria-expanded')
  const revealed = await overlay.evaluate(
    (root, box) =>
      [0.25, 0.5, 0.75].every((dx) =>
        [0.25, 0.5].every((dy) => {
          const hit = document.elementFromPoint(box.x + box.width * dx, box.y + box.height * dy)
          return (
            hit?.closest('webview') === root.querySelector('webview') && !!hit?.closest('webview')
          )
        })
      ),
    editBox
  )
  ctx.check(
    '收起后托盘主体原位置命中网页',
    collapsed === 'false' && openBox.height > closedBox.height && revealed,
    {
      expandedHeight: openBox.height,
      collapsedHeight: closedBox.height,
      hitWebview: revealed
    }
  )
  if (revealed && collapsed === 'false') {
    ctx.step('在原编辑区单击，核对网页实际收到点击')
    const position = { x: editBox.x + editBox.width / 2, y: editBox.y + editBox.height / 4 }
    const origin = await web.boundingBox()
    requireFixture(origin, '无法定位当前网页')
    const zoom = await web.evaluate(async (guest) => {
      await guest.executeJavaScript(
        'window.__M148Click = null; document.addEventListener("click", event => { if (event.isTrusted) window.__M148Click = [event.clientX, event.clientY] }, { capture: true, once: true })'
      )
      return guest.getZoomFactor()
    })
    await ctx.page.mouse.click(position.x, position.y)
    const hit = await until(() =>
      web.evaluate((guest) => guest.executeJavaScript('window.__M148Click'))
    ).catch(() => null)
    ctx.check(
      '网页在原编辑区收到一次真实点击',
      hit !== null &&
        Math.abs(hit[0] * zoom + origin.x - position.x) < 3 &&
        Math.abs(hit[1] * zoom + origin.y - position.y) < 3,
      { position, hit, zoom }
    )
  }
  await ctx.shot('collapsed', overlay)
  ctx.step('再次展开并核对未保存正文和意图')
  await header.click()
  await editor.waitFor()
  const after = await read()
  ctx.check(
    '再次展开后的正文、意图和原批注列表一致',
    (await header.getAttribute('aria-expanded')) === 'true' && isDeepStrictEqual(after, before),
    { before, after }
  )
  await ctx.shot('expanded-after', tray)
}
