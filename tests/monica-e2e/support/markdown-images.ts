import { randomUUID } from 'node:crypto'
import { readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { Locator, Page, TestInfo } from '@playwright/test'
import { expect } from '../../e2e/app-fixtures/workbench-app'
import { openFileExplorer } from '../../e2e/editor/file-explorer/file-explorer'
import { evidence } from './evidence'

const svg =
  '<svg xmlns="http://www.w3.org/2000/svg" width="96" height="32"><rect width="96" height="32" fill="teal"/></svg>'
export const imageUrl = `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`
export const markdownImage = `![青色横条](${imageUrl})`

export async function readImage(body: Locator) {
  const image = body.getByAltText('青色横条', { exact: true })
  await expect(image).toBeVisible()
  await expect(image).toHaveAttribute('src', imageUrl)
  await image.evaluate((element: HTMLImageElement) => element.decode())
  await expect(image).toBeInViewport()
  const size = await image.evaluate((element: HTMLImageElement) => [
    element.naturalWidth,
    element.naturalHeight
  ])
  expect(size).toEqual([96, 32])
  return `图片「${await image.getAttribute('alt')}」与文件中的 SVG 来源一致，解码尺寸 ${size.join(' × ')}。`
}

export async function withMarkdownPreview(
  page: Page,
  repo: string,
  info: TestInfo,
  content: string,
  expected: string,
  verify: (body: Locator) => Promise<string>,
  ids: string[]
) {
  const name = `images-${randomUUID().slice(0, 8)}.md`
  const file = path.join(repo, name)
  const source = `# 内嵌图片核对\n\n${content}\n`
  const proof = await evidence(page, info)
  let created = false
  try {
    await writeFile(file, source, { flag: 'wx' })
    created = true
    await openFileExplorer(page)
    const row = page.locator('[data-orca-explorer-shell] [data-file-explorer-row]').filter({
      has: page.getByText(name, { exact: true })
    })
    const header = page.locator('.editor-header-path:visible').filter({ hasText: name })
    await proof.check('从文件树打开文档', '编辑器路径显示所选文件名。', header, async () => {
      await row.click()
      await expect(header).toBeVisible({ timeout: 20000 })
      expect(await readFile(file, 'utf8')).toBe(source)
      return `编辑器打开 ${name}，已从磁盘核对原文。`
    })
    const body = page.locator('.markdown-preview:visible .markdown-body')
    await proof.check(
      '从路径菜单打开 Markdown 预览',
      expected,
      body,
      async () => {
        await header.click({ button: 'right' })
        await page
          .getByRole('menuitem', { name: /打开 Markdown 预览|Open Markdown Preview/i })
          .click()
        await expect(body.getByRole('heading', { name: '内嵌图片核对' })).toBeVisible({
          timeout: 20000
        })
        return verify(body)
      },
      ids
    )
  } finally {
    try {
      if (created) {
        await rm(file, { force: true })
      }
    } finally {
      await proof.close()
    }
  }
}
