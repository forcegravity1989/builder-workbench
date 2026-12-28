import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { openLocalChat, pasteChatImage } from '../../support/chat-image'
import { test, evidence } from '../../support/evidence'
import { pointNotes } from '../../support/point-notes'

test(
  'M237-01 · 从图片预览返回原聊天并保留图文草稿',
  {
    annotation: [
      ...pointNotes('M237', ['backToChat']),
      { type: '场景', description: '粘贴图片后查看大图，分别使用关闭预览按钮和 Esc 退出预览。' },
      { type: '环境', description: '本机工作树' },
      { type: '前提', description: '临时 Git 项目可打开 Codex 聊天，无需发送消息。' },
      { type: '范围', description: '只核对草稿图片预览和返回，不覆盖已发送消息、批注或视频。' }
    ]
  },
  async ({ workbenchPage: page }, info) => {
    const proof = await evidence(page, info)
    try {
      await openLocalChat(page)
      const editor = page.locator('.tiptap[contenteditable=true]:visible')
      const thumbnail = page.getByRole('img', { name: /^(粘贴的图片|Pasted image)$/ })
      const preview = page
        .getByRole('dialog')
        .filter({ has: page.locator('[data-native-chat-media-viewport]') })
      const closePreview = preview.getByRole('button', { name: /^(关闭预览|Close preview)$/ })
      const draft = '查看图片后继续编辑这条草稿'
      await editor.fill(draft)
      await pasteChatImage(editor)
      await expect(thumbnail).toBeVisible()
      const activeTab = () => page.evaluate(() => window.__store!.getState().activeTabId)
      const tab = await activeTab()
      expect(tab).toBeTruthy()
      for (const action of ['关闭预览', 'Esc']) {
        await thumbnail.click()
        await proof.check(
          `打开图片准备使用${action}`,
          '关闭预览文字与叉号位于同一按钮内。',
          closePreview,
          async () => {
            await expect(closePreview).toBeVisible()
            await expect(closePreview).toHaveText(/^(关闭预览|Close preview)$/)
            await expect(closePreview.locator('svg')).toBeVisible()
            return `预览按钮显示「${await closePreview.innerText()}」，文字和叉号共用一个按钮。`
          }
        )
        await (action === '关闭预览' ? closePreview.click() : page.keyboard.press('Escape'))
        await proof.check(
          `使用${action}退出预览`,
          '原聊天中的草稿文字和缩略图均保留。',
          editor,
          async () => {
            await expect(preview).toBeHidden()
            await expect(editor).toContainText(draft)
            await expect(thumbnail).toBeVisible()
            expect(await activeTab()).toBe(tab)
            return `仍在原标签页，图片可见，草稿为「${await editor.innerText()}」。`
          }
        )
      }
    } finally {
      await proof.close()
    }
  }
)
