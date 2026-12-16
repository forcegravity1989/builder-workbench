import { Blocked, requireFixture } from './support.mjs'

const message = 'Monica feedback evaluator fixture'
const fileName = 'monica-eval.png'
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGPw8/sPAAKJAZxVVceKAAAAAElFTkSuQmCC',
  'base64'
)

export async function feedback(ctx) {
  const { page } = ctx
  const dialog = page.getByRole('dialog', { name: /发送反馈|Send Feedback/i })
  requireFixture(!(await dialog.isVisible()), '测试开始前反馈弹窗应已关闭')
  const field = dialog.locator('textarea')
  const draft = await page.evaluate(() => {
    const { feedback, submitAnonymously } = window.__store.getState().feedbackDraft
    return { empty: !feedback, submitAnonymously }
  })
  requireFixture(draft.empty, '需要无反馈草稿的专用测试 profile')
  const version = await page.evaluate(() => window.api.updater.getVersion())
  requireFixture(
    typeof version === 'string' && version.trim() && version !== 'unknown',
    '无法读取客户端版本'
  )
  ctx.issue('WeLink 实际送达', new Blocked('需要经授权的反馈群与独立群端读回'))

  try {
    ctx.step('从帮助菜单打开反馈')
    await page.getByRole('button', { name: /^(帮助|Help)$/ }).click()
    await page.getByRole('menuitem', { name: /发送反馈|Send Feedback/i }).click()
    await dialog.waitFor()
    await page.waitForFunction(
      (textarea) => {
        return textarea?.value.includes('\nOS:')
      },
      await field.elementHandle()
    )
    const footer = await field.evaluate((textarea, expectedVersion) => {
      const lines = textarea.value.split(/\r?\n/)
      return {
        monica: lines.includes(`Monica: ${expectedVersion}`),
        orca: lines.includes(`Orca: ${expectedVersion}`),
        os: lines.some((line) => /^OS:\s+\S/.test(line))
      }
    }, version.trim())
    const mentionsMonica =
      (await dialog
        .locator('p')
        .filter({ hasText: /Monica/i })
        .count()) > 0
    ctx.check('反馈说明提及 Monica', mentionsMonica, mentionsMonica)
    ctx.check(
      '页脚标记 Monica 并包含当前版本和系统',
      footer.monica && !footer.orca && footer.os,
      footer
    )

    // Wait for the opening transition before capturing the field in a background window.
    await field.click({ timeout: 20000 })
    await ctx.shot('空白反馈的版本和系统页脚', field)
    ctx.step('填写合成反馈并添加合成截图')
    await field.press('Control+Home')
    await field.press('Home')
    await field.pressSequentially(message)
    const containsMessage = await field.evaluate(
      (textarea, text) => textarea.value.startsWith(text),
      message
    )
    ctx.check('反馈文本已填写', containsMessage, containsMessage)
    await dialog.locator('input[type=file]').setInputFiles({
      name: fileName,
      mimeType: 'image/png',
      buffer: png
    })
    const preview = dialog.getByRole('img', { name: fileName, exact: true })
    await preview.waitFor()
    const decoded = await preview.evaluate(async (image) => {
      await image.decode()
      return image.naturalWidth > 0 && image.naturalHeight > 0
    })
    ctx.check('合成截图已生成预览', decoded, decoded)
    await ctx.shot('合成图片预览', preview.locator('..'))
    const enabled = await dialog.getByRole('button', { name: /^(发送|Send)$/i }).isEnabled()
    ctx.check('表单接受文本和图片并启用发送按钮', enabled, enabled)
  } finally {
    if (await dialog.isVisible()) {
      await dialog.getByRole('button', { name: /^(取消|Cancel)$/i }).click()
      await dialog.waitFor({ state: 'hidden' })
    }
    await page.evaluate((submitAnonymously) => {
      const state = window.__store.getState()
      state.clearFeedbackDraft()
      state.setFeedbackDraft({ submitAnonymously })
    }, draft.submitAnonymously)
  }
}
