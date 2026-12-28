import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { test } from '../../support/evidence'
import {
  imageUrl,
  markdownImage,
  readImage,
  withMarkdownPreview
} from '../../support/markdown-images'
import { pointNotes } from '../../support/point-notes'

for (const [id, key, syntax, content] of [
  ['01', 'markdown', 'Markdown', markdownImage],
  ['02', 'html', 'HTML', `<img alt="青色横条" src="${imageUrl}">`]
]) {
  test(
    `M215-${id} · 打开文档预览，能看到用 ${syntax} 嵌入的青色横条`,
    {
      annotation: [
        ...pointNotes('M215', [key]),
        { type: '场景', description: `打开本地文档预览，查看用 ${syntax} 写入的青色横条。` },
        { type: '环境', description: '本机工作树' },
        { type: '前提', description: '临时仓库中的文档含一张 Base64 编码的 SVG 图片。' },
        { type: '范围', description: '仅覆盖文件预览中的 SVG，未覆盖其他格式、富文本编辑与粘贴。' }
      ]
    },
    async ({ workbenchPage: page, seededRepoPath }, info) => {
      await withMarkdownPreview(
        page,
        seededRepoPath,
        info,
        content,
        '预览显示文件中的青色横条，图片可解码，原始尺寸为 96 × 32。',
        readImage
      )
    }
  )
}

test(
  'M215-03 · 打开预览，内嵌图片正常显示，误填的纯文本图片地址被清空',
  {
    annotation: [
      ...pointNotes('M215', ['source']),
      { type: '场景', description: '对照同一文件中的内嵌 SVG 和把纯文本当作图片的标签。' },
      { type: '环境', description: '本机工作树' },
      { type: '前提', description: '分别用 Markdown 和 HTML 把同一段 Base64 纯文本当作图片。' },
      { type: '范围', description: '仅检查预览中图片的来源属性，未覆盖其他类型和链接。' }
    ]
  },
  async ({ workbenchPage: page, seededRepoPath }, info) => {
    await withMarkdownPreview(
      page,
      seededRepoPath,
      info,
      `${markdownImage}\n\n![Markdown 对照](data:text/plain;base64,SGVsbG8=)\n\n<img alt="HTML 对照" src="data:text/plain;base64,SGVsbG8=">`,
      'SVG 显示正常，两种纯文本对照均保留图片标签，来源为空。',
      async (body) => {
        const actual = await readImage(body)
        const observed: string[] = []
        for (const alt of ['Markdown 对照', 'HTML 对照']) {
          const blocked = body.getByAltText(alt, { exact: true })
          await expect(blocked).toHaveCount(1)
          const src = await blocked.getAttribute('src')
          expect(src ?? '').toBe('')
          observed.push(`${alt}的来源属性为 ${JSON.stringify(src)}`)
        }
        return `${actual} ${observed.join('，')}。`
      }
    )
  }
)

test(
  'M215-04 · 打开预览，内嵌图片正常显示，指向图片数据的链接只剩文字',
  {
    annotation: [
      ...pointNotes('M215', ['link']),
      { type: '场景', description: '对照同一图片数据用于显示和跳转时的结果，并检查普通链接。' },
      { type: '环境', description: '本机工作树' },
      { type: '前提', description: '文档包含一张内嵌图、指向该图的链接和普通网页链接。' },
      { type: '范围', description: '检查预览中的链接目标，未点击或访问外部页面。' }
    ]
  },
  async ({ workbenchPage: page, seededRepoPath }, info) => {
    const web = 'https://example.org/'
    await withMarkdownPreview(
      page,
      seededRepoPath,
      info,
      `${markdownImage}\n\n[普通网页](${web}) 和 [图片数据](${imageUrl})`,
      'SVG 正常显示，普通链接保留网址，图片数据链接只保留文字和空目标。',
      async (body) => {
        const actual = await readImage(body)
        const normal = body.getByRole('link', { name: '普通网页' })
        await expect(normal).toHaveAttribute('href', web)
        const blocked = body.locator('a').filter({ hasText: '图片数据' })
        await expect(blocked).toBeVisible()
        const href = await blocked.getAttribute('href')
        expect(href ?? '').toBe('')
        return `${actual}普通网页目标为 ${await normal.getAttribute('href')}，图片数据${href ? '生成了跳转地址' : '没有生成跳转地址'}。`
      }
    )
  }
)
