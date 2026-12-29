import { randomUUID } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { openFileExplorer } from '../../../e2e/editor/file-explorer/file-explorer'
import { projectTest as test } from '../../support/project-links'
import { previewPlacement } from '../../support/browser-placement'
import { evidence } from '../../support/evidence'
import { pointNotes } from '../../support/point-notes'

const modes = [
  ['current', '', '仅有原窗格，使用当前窗格展示', '原窗格新标签'],
  ['split', 'New', '使用分屏展示，尚无邻窗', '新建右窗格'],
  ['reuse', 'Reuse', '使用分屏展示，右侧已有空窗格', '原有空白右窗格'],
  ['occupied', 'Occupied', '使用分屏展示，右侧另有终端', '已有右窗格并保留右侧终端'],
  ['empty', 'Empty', '使用分屏展示，当前选中的是右侧空窗格', '当前空白窗格']
] as const

for (const entry of ['editor', 'tree'] as const) {
  for (const [index, [mode, key, start, destination]] of modes.entries()) {
    const editor = entry === 'editor'
    if (editor && mode === 'empty') {
      continue
    }
    const id = String((editor ? 7 : 11) + index).padStart(2, '0')
    const current = mode === 'current'
    const condition = current ? `current/${entry}` : `split/${entry}${key}`
    const action = editor ? '在编辑器点击预览' : '在文件树右键选择用内置浏览器打开'
    const source = editor ? '源文件' : '终端'
    const back = `切回原${source}标签`
    const setup = editor ? '在文件树打开 HTML 源文件' : '找到文件树中的 HTML 文件'
    const steps = [setup, action, ...(current ? [back] : [])]
    const ids = [`M096/${condition}`]
    test(
      `M096-${id} · ${action}，在${destination}查看 HTML`,
      {
        annotation: [
          ...pointNotes('M096', { [condition]: steps }),
          { type: '场景', description: `${action}，核对网页正文和原${source}。` },
          { type: '前提', description: `临时项目包含一份本地 HTML。${start}。` },
          { type: '环境', description: '本机工作树' },
          {
            type: '范围',
            description: '核对本地 HTML 的打开位置、原标签和工作树。远端文件及未保存内容另验。'
          }
        ]
      },
      async ({ workbenchPage: page, projects }, info) => {
        const name = 'preview-source.html'
        const heading = `本地预览 ${randomUUID().slice(0, 8)}`
        await writeFile(path.join(projects.A, name), `<meta charset="utf-8"><h1>${heading}</h1>`, {
          flag: 'wx'
        })
        await openFileExplorer(page)
        const row = page
          .locator('[data-orca-explorer-shell] [data-file-explorer-row]')
          .filter({ has: page.getByText(name, { exact: true }) })
        const header = page.locator('.editor-header-path:visible').filter({ hasText: name })
        const proof = await evidence(page, info)
        try {
          let check!: Awaited<ReturnType<typeof previewPlacement>>
          await proof.check(
            setup,
            `${start}，能看到 ${name}。`,
            editor ? header : row,
            async () => {
              await expect(row).toBeVisible()
              if (editor) {
                await row.click()
                await expect(header).toBeVisible()
              }
              check = await previewPlacement(page, mode, editor ? header : undefined)
              return `${name}，${await check.prepare()}`
            },
            ids
          )
          await proof.check(
            action,
            `在${destination}显示「${heading}」，原${source}保留。`,
            check.web,
            () =>
              check.open(heading, async () => {
                if (editor) {
                  await page.getByRole('button', { name: /^(预览|Preview)$/ }).click()
                } else {
                  await row.click({ button: 'right' })
                  await page
                    .getByRole('menuitem', {
                      name: /在 .*浏览器中打开|Open in (Orca|Monica) Browser/i
                    })
                    .click()
                }
              }),
            ids
          )
          if (current) {
            await proof.check(
              back,
              `同一窗格重新显示原${source}。`,
              check.originalTab,
              check.restore,
              ids
            )
          }
        } finally {
          await proof.close()
        }
      }
    )
  }
}
