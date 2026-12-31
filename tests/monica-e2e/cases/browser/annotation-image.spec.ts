import type { Locator } from '@playwright/test'
import { PNG } from 'pngjs'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { evidence, test } from '../../support/evidence'
import { pointNotes } from '../../support/point-notes'
import { withRefreshPage } from '../../support/refresh'
import { handleStatusNotice } from '../../support/status-notice'

const paste = '独立批注第一段，粘贴左红右蓝的测试图'
const other = '按 Esc 收起批注，点选第二段核对没有图片'
const recover = '再次收起并重选第一段，打开恢复的图片预览'
const ids = ['M103/draft/image']

function pattern() {
  const image = new PNG({ width: 96, height: 96 })
  for (let offset = 0; offset < image.data.length; offset += 4) {
    const red = (offset / 4) % image.width < image.width / 2
    image.data.set(red ? [245, 20, 20, 255] : [20, 20, 245, 255], offset)
  }
  return PNG.sync.write(image).toString('base64')
}

// Sample the actual rendering, including the reopened preview backed by the stored file.
async function verifyPattern(image: Locator) {
  await expect(image).toHaveCount(1)
  await expect(image).toBeVisible()
  await expect
    .poll(async () => {
      const shot = PNG.sync.read(await image.screenshot())
      const sample = (x: number) => {
        const i = 4 * (Math.floor(shot.height / 2) * shot.width + Math.floor(x * shot.width))
        return shot.data.subarray(i, i + 3)
      }
      const [red, green, blue] = sample(0.25)
      const [rightRed, rightGreen, rightBlue] = sample(0.75)
      return (
        red > 185 && green < 70 && blue < 70 && rightRed < 70 && rightGreen < 70 && rightBlue > 185
      )
    })
    .toBe(true)
}

test.use({ trace: 'off', video: 'off', screenshot: 'off' })
test(
  'M103-02 · 收起网页批注后，贴图只在原段落恢复一次，预览图案不变',
  {
    tag: '@headful',
    annotation: [
      ...pointNotes('M103', { 'draft/image': [paste, other, recover] }),
      { type: '环境', description: '专用剪贴板' },
      {
        type: '场景',
        description: '同一次独立批注中切换两个段落，确认第一段未提交的贴图不会丢失或串到另一段。'
      },
      {
        type: '前提',
        description:
          'Windows 专用测试账号已关闭剪贴板历史和同步，允许清空剪贴板，使用本机回环页面。'
      },
      {
        type: '范围',
        description: '仅检查系统粘贴、临时收起和图片预览。未提交批注、启动智能体或跨页面恢复。'
      }
    ]
  },
  async ({ workbenchPage: page, electronApp }, info) => {
    test.skip(
      process.platform !== 'win32' ||
        process.env.MONICA_E2E_PRIVATE_DESKTOP !== '1' ||
        process.env.MONICA_E2E_TEST_CLIPBOARD !== '1',
      '需明确授权的专用测试剪贴板'
    )
    await handleStatusNotice(page)
    const proof = await evidence(page, info)
    const errors: unknown[] = []
    let used = false
    try {
      await withRefreshPage(
        page,
        async ({ web, read, requests }) => {
          await expect.poll(read).toBe('原型正文\n对照段落')
          const pane = page
            .locator('[data-browser-overlay-tab-id]')
            .filter({ has: page.locator('webview:visible') })
          const shortcut = pane.locator('[data-browser-standalone-annotate-button]')
          const input = page.locator('#browser-annotation-comment')
          const card = page.getByRole('dialog').filter({ has: input })
          const thumb = card.locator('button[aria-busy="false"] img')
          const preview = page.locator('[data-native-chat-media-viewport] img:visible')
          const select = async (first: boolean) => {
            await expect(shortcut).toHaveAttribute('aria-pressed', 'true')
            await expect
              .poll(() =>
                web.evaluate((guest: Electron.WebviewTag) =>
                  guest.executeJavaScript(
                    "!!document.getElementById('__orca-grab-host')?.hasAttribute('data-orca-grab-awaiting')"
                  )
                )
              )
              .toBe(true)
            const zoom = await web.evaluate((guest: Electron.WebviewTag) => guest.getZoomFactor())
            await web.click({ position: { x: 35 * zoom, y: (first ? 30 : 94) * zoom } })
            await expect(
              card.getByText(first ? '原型正文' : '对照段落', { exact: true })
            ).toBeVisible()
            expect(requests()).toBe(1)
          }
          const dismiss = async () => {
            await input.press('Escape')
            await expect(input).toHaveCount(0)
          }
          await proof.check(
            paste,
            '第一段出现一张左红右蓝的已保存缩略图。',
            card,
            async () => {
              await shortcut.click()
              await select(true)
              await input.fill('查看这张图')
              used = true
              expect(
                await electronApp.evaluate(async ({ clipboard, nativeImage }, data) => {
                  await clipboard.clear()
                  await clipboard.writeImage(
                    nativeImage.createFromBuffer(Buffer.from(data, 'base64'))
                  )
                  return (await clipboard.readImage()).getSize()
                }, pattern())
              ).toEqual({ width: 96, height: 96 })
              await input.press('Control+v')
              await verifyPattern(thumb)
              await electronApp.evaluate(async ({ clipboard }) => {
                await clipboard.clear()
              })
              return '系统剪贴板为 96 × 96 图像，粘贴后仅一张缩略图，左右颜色匹配。已清空测试剪贴板。'
            },
            ids
          )
          await proof.check(
            other,
            '仍在独立批注模式，第二段既无第一段的文字也无图。',
            card,
            async () => {
              await dismiss()
              await select(false)
              await expect(input).toHaveValue('')
              await expect(card.locator('img, [data-native-chat-copy-image-src]')).toHaveCount(0)
              return '第二段编辑框为空，没有图片或待处理的附件。'
            },
            ids
          )
          await proof.check(
            recover,
            '第一段恢复一张贴图，预览仍为左红右蓝，没有重复。',
            preview,
            async () => {
              await dismiss()
              await select(true)
              await expect(input).toHaveValue('查看这张图')
              await verifyPattern(thumb)
              await expect(card.locator('img')).toHaveCount(1)
              await thumb.click()
              await verifyPattern(preview)
              expect(requests()).toBe(1)
              return '页面未重载，第一段恢复一张缩略图，打开大图后两侧像素仍为左红右蓝。'
            },
            ids
          )
          await page.getByRole('button', { name: /^(关闭预览|Close preview)$/i }).click()
          await expect(preview).toBeHidden()
        },
        () =>
          '<div id="first" style="height:64px">原型正文</div><div id="second" style="height:64px">对照段落</div>'
      )
    } catch (error) {
      errors.push(error)
    } finally {
      if (used) {
        await electronApp
          .evaluate(async ({ clipboard }) => {
            await clipboard.clear()
          })
          .catch((error) => errors.push(error))
      }
      await proof.close().catch((error) => errors.push(error))
    }
    if (errors.length) {
      throw new AggregateError(errors, '批注贴图或专用剪贴板清理失败')
    }
  }
)
