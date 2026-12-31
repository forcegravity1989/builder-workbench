import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { evidence, test } from '../../support/evidence'
import { pointNotes } from '../../support/point-notes'
import { handleStatusNotice } from '../../support/status-notice'

const infoName = '从帮助菜单打开反馈，核对产品和版本'
const attach = '填写一条测试反馈并添加一张测试图片'
const filename = 'monica-eval.png'
// The same 1 × 1 synthetic image as the independent feedback check. No desktop pixels or upload.
const image = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGPw8/sPAAKJAZxVVceKAAAAAElFTkSuQmCC',
  'base64'
)

const open = '从主窗口左侧导航打开帮助'

test(
  'M004-02 · 从帮助查看 Monica 版本信息，填写反馈后能预览图片',
  {
    annotation: [
      ...pointNotes(
        'M004',
        { 'identity/menu': open },
        { M016: { 'brand/help': infoName, 'route/preview': attach } }
      ),
      { type: '场景', description: '用户从帮助发起反馈，核对产品版本和随附图片。' },
      { type: '环境', description: '本机工作树' },
      { type: '前提', description: '桌面版主窗口可用，左侧导航可见。' },
      {
        type: '范围',
        description:
          '只检查帮助入口、反馈页脚和发送前预览，取消退出。未触发更新、发送反馈或检查收件端。'
      }
    ]
  },
  async ({ workbenchPage: page }, info) => {
    await handleStatusNotice(page)
    const proof = await evidence(page, info)
    const menu = page.getByRole('menu')
    try {
      await proof.check(
        open,
        '菜单中的关于项明确标明 Monica，旁边提供检查更新。',
        menu,
        async () => {
          await page.getByRole('button', { name: /^(帮助|Help)$/i }).click()
          const about = menu.getByRole('menuitem', { name: /^(关于|About)\s*Monica$/i })
          const check = menu.getByRole('menuitem', { name: /检查更新|Check for Updates/i })
          await expect(about).toBeVisible()
          await expect(about).toBeEnabled()
          await expect(check).toBeVisible()
          return `帮助菜单显示「${await about.innerText()}」和「${await check.innerText()}」。`
        },
        ['M004/identity/menu']
      )
      const dialog = page.getByRole('dialog', { name: /发送反馈|Send Feedback/i })
      const field = dialog.locator('textarea')
      await proof.check(
        infoName,
        '反馈页脚标有 Monica、当前版本和操作系统，未将版本标为 Orca。',
        field,
        async () => {
          await menu.getByRole('menuitem', { name: /发送反馈|Send Feedback/i }).click()
          const version = await page.evaluate(() => window.api.updater.getVersion())
          expect(version.trim()).not.toMatch(/^(unknown)?$/i)
          await expect(field).toHaveValue(/\nOS:/)
          const lines = (await field.inputValue()).split(/\r?\n/)
          expect(lines).toContain(`Monica: ${version.trim()}`)
          expect(lines).not.toContain(`Orca: ${version.trim()}`)
          expect(lines.some((line) => /^OS:\s+\S/.test(line))).toBe(true)
          return `页脚中的 Monica 版本与当前运行版本 ${version.trim()} 一致，系统信息存在。`
        },
        ['M016/brand/help']
      )
      const preview = dialog.getByRole('img', { name: filename, exact: true })
      await proof.check(
        attach,
        '输入内容保留，图片可预览，发送按钮可用。',
        dialog,
        async () => {
          const message = 'Monica 反馈附件测试'
          await field.press('ControlOrMeta+Home')
          await field.pressSequentially(message)
          const saved = await field.inputValue()
          expect(saved.startsWith(message)).toBe(true)
          await dialog
            .locator('input[type=file]')
            .setInputFiles({ name: filename, mimeType: 'image/png', buffer: image })
          await expect(preview).toBeVisible()
          const size = await preview.evaluate(async (img: HTMLImageElement) => {
            await img.decode()
            return [img.naturalWidth, img.naturalHeight]
          })
          expect(size).toEqual([1, 1])
          await expect(field).toHaveValue(saved)
          await expect(dialog.getByRole('button', { name: /^(发送|Send)$/i })).toBeEnabled()
          return `反馈文字在原位置，图片已解码，尺寸 ${size.join(' × ')}。发送按钮可用，未发送。`
        },
        ['M016/route/preview']
      )
      await dialog.getByRole('button', { name: /^(取消|Cancel)$/i }).click()
      await expect(dialog).toBeHidden()
    } finally {
      await proof.close()
    }
  }
)
