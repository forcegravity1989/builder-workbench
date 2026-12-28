import { isDeepStrictEqual } from 'node:util'
import { withAnnotation } from './annotate.mjs'
import { requireFixture } from './support.mjs'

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
  await ctx.shot('collapsed', overlay)
  ctx.step('再次展开并核对未保存正文和意图')
  await header.click()
  await editor.waitFor()
  const after = await read()
  ctx.check(
    '再次展开后的正文和意图一致',
    (await header.getAttribute('aria-expanded')) === 'true' && isDeepStrictEqual(after, before),
    { before, after }
  )
  await ctx.shot('expanded-after', tray)
}
