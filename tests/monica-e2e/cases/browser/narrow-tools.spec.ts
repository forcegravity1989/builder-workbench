import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { openFileExplorer } from '../../../e2e/editor/file-explorer/file-explorer'
import { projectTest as test } from '../../support/project-links'
import { previewPlacement } from '../../support/browser-placement'
import { withRefreshPage } from '../../support/refresh'
import { evidence } from '../../support/evidence'
import { pointNotes } from '../../support/point-notes'

const fold = '从宽窗缩到组合按钮折叠，打开浏览器菜单'
const grab = '从更多菜单抓取正文，右键查看复制操作'
const draw = '回到更多菜单选择绘制，在截图上画一笔'
const preview = '恢复宽窗，从文件树打开本地文档预览'
const ids = ['M102/tools/narrow']
const shortcut = '[data-browser-standalone-annotate-button]'
const combined = /^(注释、抓取或绘制|Annotate, grab or draw)$/i
test(
  'M102-04 · 缩窄网页后从更多菜单抓取和绘制，文档预览仍用组合按钮',
  {
    annotation: [
      ...pointNotes('M102', { 'tools/narrow': [fold, grab, draw], 'toggle/preview': preview }),
      { type: '场景', description: '保持独立批注偏好开启，比较窄窗网页和宽窗文档预览。' },
      { type: '环境', description: '本机工作树' },
      {
        type: '前提',
        description: '一个普通网页和一个本地 HTML，首次打开网页时独立、组合按钮均可见。'
      },
      { type: '范围', description: '核对实际菜单操作和画布笔画。不写系统剪贴板，不发送批注。' }
    ]
  },
  async ({ workbenchPage: page, projects }, info) => {
    const proof = await evidence(page, info)
    const original = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }))
    try {
      await withRefreshPage(
        page,
        async ({ web, read, requests }) => {
          await expect.poll(read).toBe('文档 1')
          const tool = page.locator(shortcut)
          const group = page.getByRole('button', { name: combined })
          const more = page.getByRole('button', { name: /^(浏览器菜单|Browser menu)$/i })
          const grabRow = page.getByRole('menuitemcheckbox', {
            name: /抓取页面元素|Grab page element/i
          })
          const drawRow = page.getByRole('menuitemcheckbox', {
            name: /在截图上绘制|Draw on screenshot/i
          })
          const palette = page.locator('[data-browser-annotate-palette]:visible')
          await proof.check(
            fold,
            '独立按钮保留，组合按钮折叠，更多菜单可抓取和绘制。',
            grabRow,
            async () => {
              await expect(tool).toBeVisible()
              await expect(group).toBeVisible()
              const width = await web.evaluate((e) => e.clientWidth)
              await page.setViewportSize({ ...original, width: original.width - width + 300 })
              await expect(group).toBeHidden()
              await expect(tool).toBeVisible()
              await more.click()
              await expect(grabRow).toBeEnabled()
              await expect(drawRow).toBeEnabled()
              const now = await web.evaluate((e) => e.clientWidth)
              expect(now).toBeLessThan(width)
              return `网页宽度从 ${width} 变为 ${now}，菜单中的抓取和绘制均可用。`
            },
            ids
          )
          const copy = page.getByRole('menuitem', { name: /复制内容|Copy Contents/i })
          await proof.check(
            grab,
            '页面进入抓取，右键正文出现可用的复制内容操作。',
            copy,
            async () => {
              await grabRow.click()
              await expect(palette).toBeVisible()
              await expect
                .poll(() =>
                  web.evaluate((guest: Electron.WebviewTag) =>
                    guest.executeJavaScript(
                      "!!document.getElementById('__orca-grab-host')?.hasAttribute('data-orca-grab-awaiting')"
                    )
                  )
                )
                .toBe(true)
              await web.click({ button: 'right', position: { x: 45, y: 36 } })
              await expect(copy).toBeVisible()
              await expect(copy).toBeEnabled()
              return copy.innerText()
            },
            ids
          )
          const markup = page.locator('[data-orca-markup-overlay]:visible')
          await proof.check(
            draw,
            '截图加载后，复制标注从不可用变为可用。',
            markup,
            async () => {
              await page.getByRole('menuitem', { name: /^(取消|Cancel)$/i }).click()
              await expect(palette).toBeHidden()
              await more.click()
              await drawRow.click()
              const canvas = markup.locator('canvas')
              const button = palette.getByRole('button', { name: /^(复制标注|Copy markup)$/i })
              await expect(canvas).toBeVisible()
              await expect
                .poll(() =>
                  markup
                    .locator('img')
                    .evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0)
                )
                .toBe(true)
              await expect(button).toBeDisabled()
              const box = await canvas.boundingBox()
              if (!box || box.width < 100 || box.height < 100) {
                throw new Error('未取得可绘制区域')
              }
              await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
              await page.mouse.down()
              try {
                await page.mouse.move(box.x + box.width * 0.7, box.y + box.height * 0.6, {
                  steps: 10
                })
              } finally {
                await page.mouse.up()
              }
              await expect(button).toBeEnabled()
              expect(requests()).toBe(1)
              return `画布宽度 ${box.width}，绘制后复制标注可用，网页请求 ${requests()} 次。`
            },
            ids
          )
          await page.setViewportSize(original)
          await expect(group).toBeVisible()
          await group.click()
          await expect(markup).toBeHidden()
        },
        (n) => `<div style="height:110px">文档 ${n}</div>`
      )
      const name = 'tool-preview.html'
      const heading = '文档工具栏对照'
      await writeFile(path.join(projects.A, name), `<meta charset="utf-8"><h1>${heading}</h1>`, {
        flag: 'wx'
      })
      await openFileExplorer(page)
      const row = page
        .locator('[data-orca-explorer-shell] [data-file-explorer-row]')
        .filter({ has: page.getByText(name, { exact: true }) })
      await expect(row).toBeVisible()
      const check = await previewPlacement(page, 'current')
      await check.prepare()
      const toolbar = page.getByRole('button', { name: combined })
      await proof.check(
        preview,
        '文档正文正确，组合按钮可用，没有独立批注按钮。',
        toolbar,
        async () => {
          const actual = await check.open(heading, async () => {
            await row.click({ button: 'right' })
            await page
              .getByRole('menuitem', { name: /在 .*浏览器中打开|Open in (Orca|Monica) Browser/i })
              .click()
          })
          await expect(
            page.getByRole('button', { name: /^(重新加载预览|Reload preview)$/i })
          ).toBeVisible()
          await expect(toolbar).toBeVisible()
          await expect(toolbar).toBeEnabled()
          await expect(page.locator(shortcut)).toHaveCount(0)
          return `${actual}，只有组合按钮。`
        },
        ['M102/toggle/preview']
      )
    } finally {
      await proof.close()
    }
  }
)
