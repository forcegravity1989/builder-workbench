import type { Locator, Page } from '@playwright/test'
import { dismissSetupScriptPrompts } from '../../e2e/workspaces/sidebar/sidebar-setup-prompt'

export async function openLocalChat(page: Page) {
  await page.evaluate(async () => {
    const state = window.__store!.getState()
    state.markWorktreeCardsIntroNoticeSeen()
    state.markWorktreeCardsV2IntroNoticeSeen()
    state.markContextualToursSeen(['workbench-versions'])
    state.dismissContextualTour('workbench-versions')
    await state.updateSettings({
      agentDefaultSurface: 'chat',
      nativeChatProviders: { codex: true }
    })
  })
  await dismissSetupScriptPrompts(page)
  await page
    .getByRole('button', { name: /^(新标签页|New tab)$/ })
    .first()
    .click()
  await page.getByRole('button', { name: 'Codex', exact: true }).first().click()
}

// 在临时页面内构造粘贴事件，避免读写系统剪贴板。
export async function pasteChatImage(editor: Locator) {
  await editor.evaluate(async (element) => {
    const canvas = document.createElement('canvas')
    canvas.width = 400
    canvas.height = 240
    const ctx = canvas.getContext('2d')!
    ctx.fillStyle = '#194563'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.fillStyle = '#fff'
    ctx.font = 'bold 32px sans-serif'
    ctx.fillText('Monica · M236', 76, 130)
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve))
    if (!blob) {
      throw new Error('未生成预览图片')
    }
    const clipboardData = new DataTransfer()
    clipboardData.items.add(new File([blob], 'image.png', { type: 'image/png' }))
    element.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true })
    )
  })
}
