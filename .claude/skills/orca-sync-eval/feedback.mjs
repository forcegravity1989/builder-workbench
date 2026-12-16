import { writeFile } from 'node:fs/promises'
import { Blocked, requireFixture } from './support.mjs'

const message = 'Monica feedback evaluator fixture'
const fileName = 'monica-eval.png'
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGPw8/sPAAKJAZxVVceKAAAAAElFTkSuQmCC',
  'base64'
)

async function withFeedbackForm(ctx, exerciseForm) {
  const { page } = ctx
  const dialog = page.getByRole('dialog', { name: /发送反馈|Send Feedback/i })
  requireFixture(!(await dialog.isVisible()), '测试开始前反馈弹窗应已关闭')
  const field = dialog.locator('textarea')
  const draft = await page.evaluate(() => {
    const { feedback, submitAnonymously } = window.__store.getState().feedbackDraft
    return { empty: !feedback, submitAnonymously }
  })
  requireFixture(draft.empty, '需要无反馈草稿的专用测试 profile')
  try {
    ctx.step('从帮助菜单打开反馈')
    await page.getByRole('button', { name: /^(帮助|Help)$/ }).click()
    await page.getByRole('menuitem', { name: /发送反馈|Send Feedback/i }).click()
    await dialog.waitFor()
    await page.waitForFunction(
      (textarea) => textarea?.value.includes('\nOS:'),
      await field.elementHandle()
    )
    await exerciseForm({ page, dialog, field })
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

export async function feedback(ctx) {
  const version = await ctx.page.evaluate(() => window.api.updater.getVersion())
  requireFixture(
    typeof version === 'string' && version.trim() && version !== 'unknown',
    '无法读取客户端版本'
  )
  ctx.issue('WeLink 实际送达', new Blocked('需要经授权的反馈群与独立群端读回'))
  await withFeedbackForm(ctx, async ({ dialog, field }) => {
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
  })
}

export async function feedbackNotices(ctx) {
  ctx.issue(
    '反馈通知中的重试或详情',
    new Blocked('附件校验不产生这些动作，需单独验证带动作的业务通知')
  )
  await withFeedbackForm(ctx, async ({ page, dialog, field }) => {
    const marker = 'Synthetic M139 feedback'
    await field.fill(`${marker}\n\n${await field.inputValue()}`)
    const expected = await field.inputValue()
    const notices = page.locator('[data-sonner-toast][data-visible="true"]')
    requireFixture((await notices.count()) === 0, '需要没有其他通知的反馈初态')
    const unsupported = 'm139-invalid.txt'
    const files = Array.from({ length: 6 }, (_, index) => ({
      name: `m139-${index}.png`,
      mimeType: 'image/png',
      buffer: png
    }))
    ctx.step('上传不支持的文件和超量合成图片')
    await dialog
      .locator('input[type=file]')
      .setInputFiles([
        { name: unsupported, mimeType: 'text/plain', buffer: Buffer.from('synthetic') },
        ...files
      ])
    const typeNotice = notices.filter({ hasText: unsupported })
    const limitNotice = notices.filter({ hasText: /最多可附加 4 张图片|attach up to 4 images/i })
    await typeNotice.waitFor()
    await limitNotice.waitFor()
    const preview = dialog.getByRole('img', { name: /^m139-\d+\.png$/ })
    const names = await preview.evaluateAll((images) => images.map((image) => image.alt))
    const text = await field.inputValue()
    ctx.check(
      '输入保留且仅接收四张图片',
      text === expected &&
        JSON.stringify(names) === JSON.stringify(files.slice(0, 4).map((file) => file.name)),
      names
    )
    const measure = () =>
      page.evaluate(
        ({ unsupported }) => {
          const rows = [...document.querySelectorAll('[data-sonner-toast][data-visible="true"]')]
          return rows
            .filter(
              (row) =>
                row.textContent.includes(unsupported) ||
                /最多可附加 4 张图片|attach up to 4 images/i.test(row.textContent)
            )
            .map((row) => {
              const rect = row.getBoundingClientRect()
              const top = document.elementFromPoint(
                rect.x + rect.width / 2,
                rect.y + rect.height / 2
              )
              return { visibleAtCenter: row.contains(top), text: row.textContent }
            })
        },
        { unsupported }
      )
    const hit = await measure()
    // 短时通知会在 Playwright 等待字体加载期间消失，直接截取当前帧。
    await ctx.shot('默认堆叠的附件校验通知与输入', {
      async screenshot({ path }) {
        const session = await page.context().newCDPSession(page)
        try {
          const { data } = await session.send('Page.captureScreenshot', { format: 'png' })
          const bytes = Buffer.from(data, 'base64')
          await writeFile(path, bytes)
          return bytes
        } finally {
          await session.detach()
        }
      }
    })
    ctx.check(
      '两条校验通知各自可见且未被遮挡',
      hit.length === 2 && hit.every((notice) => notice.visibleAtCenter),
      hit
    )
    if ((await notices.count()) === 2) {
      await notices.first().hover({ timeout: 2500 })
      await page.evaluate(async () => {
        const toasts = document.querySelectorAll('[data-sonner-toast]')
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
        await Promise.allSettled(
          [...toasts]
            .flatMap((el) => el.getAnimations())
            .filter((a) => a.effect.getComputedTiming().endTime < 1500)
            .map((a) => a.finished)
        )
      })
      const expanded = await measure()
      await ctx.shot('指针移入通知区域后两条提示的显示状态')
      ctx.check(
        '指针移入后两条提示均可见',
        expanded.length === 2 && expanded.every((row) => row.visibleAtCenter),
        expanded
      )
    } else {
      ctx.issue('悬停展开', new Blocked('截图期间通知已消失'))
    }
  })
}
