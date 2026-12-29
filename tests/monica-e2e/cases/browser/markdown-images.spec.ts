import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { test } from '../../support/evidence'
import {
  imageUrl,
  markdownImage,
  readImage,
  withMarkdownPreview
} from '../../support/markdown-images'
import { pointNotes } from '../../support/point-notes'

// Fixed samples for the two encodings Chromium can decode but cannot export from Canvas.
// Both are solid teal rectangles generated at 72 x 18. No external image requests.
const samples = {
  gif: 'data:image/gif;base64,R0lGODlhSAASAIAAAAAAAAAAACH5BAQAAAAALAAAAABIABIAgACAgAAAAAIjhI+py+0Po5y02ouz3rz7D4biSJbmiabqyrbuC8fyTNd2VgAAOw==',
  avif: 'data:image/avif;base64,AAAAIGZ0eXBhdmlmAAAAAGF2aWZtaWYxbWlhZk1BMUEAAADybWV0YQAAAAAAAAAoaGRscgAAAAAAAAAAcGljdAAAAAAAAAAAAAAAAGxpYmF2aWYAAAAADnBpdG0AAAAAAAEAAAAeaWxvYwAAAABEAAABAAEAAAABAAABGgAAABsAAAAoaWluZgAAAAAAAQAAABppbmZlAgAAAAABAABhdjAxQ29sb3IAAAAAamlwcnAAAABLaXBjbwAAABRpc3BlAAAAAAAAAEgAAAASAAAAEHBpeGkAAAAAAwgICAAAAAxhdjFDgSAAAAAAABNjb2xybmNseAACAAIAAoAAAAAXaXBtYQAAAAAAAAABAAEEAQKDBAAAACNtZGF0EgAKBjgZI8WCQDIPFuAAACALPVxZ4CZJFS/A'
}
const formats = ['png', 'jpeg', 'webp', 'gif', 'avif'] as const

for (const [id, key, syntax] of [
  ['01', 'markdown', 'Markdown'],
  ['02', 'html', 'HTML']
]) {
  test(
    `M215-${id} · 打开文档预览，能看到用 ${syntax} 嵌入的六张图片`,
    {
      annotation: [
        ...pointNotes('M215', [key]),
        { type: '场景', description: `打开本地文档预览，核对 ${syntax} 写法的内嵌图。` },
        { type: '环境', description: '本机工作树' },
        {
          type: '前提',
          description: '文档用 Base64 嵌入 SVG、PNG、JPEG、WebP、GIF 和 AVIF 图片各一张。'
        },
        {
          type: '范围',
          description: '核对文件预览中的图片来源、可见性和解码尺寸，未验编辑、粘贴或动画。'
        }
      ]
    },
    async ({ workbenchPage: page, seededRepoPath }, info) => {
      const urls = await page.evaluate(() => {
        const canvas = document.createElement('canvas')
        canvas.width = 72
        canvas.height = 18
        const context = canvas.getContext('2d')!
        context.fillStyle = 'teal'
        context.fillRect(0, 0, 72, 18)
        return {
          png: canvas.toDataURL(),
          jpeg: canvas.toDataURL('image/jpeg'),
          webp: canvas.toDataURL('image/webp')
        }
      })
      const images = { svg: imageUrl, ...urls, ...samples }
      const content = Object.entries(images)
        .map(([format, url]) => {
          const name = format === 'svg' ? '青色横条' : format
          expect(url).toMatch(new RegExp(`^data:image/${format}[+;]`))
          return key === 'markdown' ? `![${name}](${url})` : `<img alt="${name}" src="${url}">`
        })
        .join('\n\n')
      await withMarkdownPreview(
        page,
        seededRepoPath,
        info,
        content,
        '六张插图均可见，SVG 为 96 × 32，其余为 72 × 18，来源与文件一致。',
        async (body) => {
          const svg = await readImage(body)
          const seen: string[] = []
          for (const format of formats) {
            const image = body.getByAltText(format, { exact: true })
            await expect(image, format).toBeVisible()
            await expect(image, format).toBeInViewport()
            await expect(image, format).toHaveAttribute('src', images[format])
            const size = await image.evaluate(async (img: HTMLImageElement) => {
              await img.decode()
              return [img.naturalWidth, img.naturalHeight]
            })
            expect(size, format).toEqual([72, 18])
            seen.push(format.toUpperCase())
          }
          return `${svg}${seen.join('、')} 均在预览中显示，尺寸均为 72 × 18。`
        },
        []
      )
    }
  )
}

test(
  'M215-03 · 打开预览，正常插图保留，纯文本和非 Base64 插图没有加载地址',
  {
    annotation: [
      ...pointNotes('M215', {
        'source/markdown': '从路径菜单打开 Markdown 预览',
        'source/html': '从路径菜单打开 Markdown 预览',
        'source/encoding': '从路径菜单打开 Markdown 预览'
      }),
      { type: '场景', description: '对照同一文件中的内嵌 SVG 和把纯文本当作图片的标签。' },
      { type: '环境', description: '本机工作树' },
      {
        type: '前提',
        description:
          '同一文档中有正常图片、当作图片的纯文本和未按 Base64 编码的 SVG，两种写法各一份。'
      },
      { type: '范围', description: '仅检查预览中图片的来源属性，未覆盖其他类型和链接。' }
    ]
  },
  async ({ workbenchPage: page, seededRepoPath }, info) => {
    await withMarkdownPreview(
      page,
      seededRepoPath,
      info,
      `${markdownImage}\n\n![Markdown 对照](data:text/plain;base64,SGVsbG8=)\n\n<img alt="HTML 对照" src="data:text/plain;base64,SGVsbG8=">\n\n![编码对照](data:image/svg+xml,%3Csvg%2F%3E)\n\n<img alt="标签编码对照" src="data:image/svg+xml,%3Csvg%2F%3E">`,
      'SVG 显示正常，纯文本及非 Base64 对照均保留图片标签，来源为空。',
      async (body) => {
        const actual = await readImage(body)
        const observed: string[] = []
        for (const alt of ['Markdown 对照', 'HTML 对照', '编码对照', '标签编码对照']) {
          const blocked = body.getByAltText(alt, { exact: true })
          await expect(blocked).toHaveCount(1)
          const src = await blocked.getAttribute('src')
          expect(src ?? '').toBe('')
          observed.push(`${alt}没有加载地址`)
        }
        return `${actual} ${observed.join('，')}。`
      },
      ['M215/source/markdown', 'M215/source/html', 'M215/source/encoding']
    )
  }
)

test(
  'M215-04 · 打开预览，普通链接保留网址，图片数据链接没有跳转地址',
  {
    annotation: [
      ...pointNotes('M215', {
        'link/markdown': '从路径菜单打开 Markdown 预览',
        'link/html': '从路径菜单打开 Markdown 预览'
      }),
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
      `${markdownImage}\n\n[普通网页](${web}) 和 [图片数据](${imageUrl})\n\n<a href="${imageUrl}">标签数据</a>`,
      'SVG 正常显示，普通链接保留网址，图片数据链接没有跳转地址。',
      async (body) => {
        const actual = await readImage(body)
        const normal = body.getByRole('link', { name: '普通网页' })
        await expect(normal).toHaveAttribute('href', web)
        const blocked = body.locator('a').filter({ hasText: '图片数据' })
        await expect(blocked).toBeVisible()
        const href = await blocked.getAttribute('href')
        expect(href ?? '').toBe('')
        const html = body.locator('a').filter({ hasText: '标签数据' })
        await expect(html).toBeVisible()
        expect((await html.getAttribute('href')) ?? '').toBe('')
        return `${actual}普通网页仍指向 ${await normal.getAttribute('href')}，两种图片数据链接都没有跳转地址。`
      },
      ['M215/link/markdown', 'M215/link/html']
    )
  }
)
