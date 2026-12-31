import { randomUUID } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { openFileExplorer } from '../../../e2e/editor/file-explorer/file-explorer'
import { projectTest as test } from '../../support/project-links'
import { previewPlacement } from '../../support/browser-placement'
import { evidence } from '../../support/evidence'
import { pointNotes } from '../../support/point-notes'

const inspectStyle = '核对上级目录的主题和图标'
const inspectRead = '查看网页尝试读取同一份主题文件的结果'
const inspectFrame = '在预览中点击「加载上级目录网页」，对照同目录网页'

async function localPreview(dir: string, heading: string) {
  const style = 'h1 { color: rgb(14, 109, 97) }'
  const icon =
    '<svg xmlns="http://www.w3.org/2000/svg" width="37" height="28"><circle cx="14" cy="14" r="12" fill="#0e6d61"/></svg>'
  await writeFile(path.join(dir, '..', 'theme.css'), style, { flag: 'wx' })
  await writeFile(path.join(dir, '..', 'badge.svg'), icon, { flag: 'wx' })
  const frame = (label: string) =>
    `<meta charset="utf-8"><body>${label}<script>parent.postMessage(document.body.innerText, '*')</script>`
  await writeFile(path.join(dir, 'inside.html'), frame('同目录内容'), { flag: 'wx' })
  await writeFile(path.join(dir, '..', 'outside.html'), frame('上级目录内容'), { flag: 'wx' })
  return `<meta charset="utf-8"><link rel="stylesheet" href="../theme.css">
    <h1>${heading}</h1><img src="../badge.svg" alt="项目标记">
    <p id="read">正在尝试读取主题文件</p>
    <script>
      window.addEventListener('message', event => {
        for (const frame of document.querySelectorAll('iframe')) {
          if (frame.contentWindow === event.source) frame.dataset.content = event.data
        }
      })
      fetch('../theme.css').then(
        () => document.querySelector('#read').textContent = '网页收到了文件响应',
        () => document.querySelector('#read').textContent = '网页读取主题文件被拒绝'
      )
    </script>
    <iframe id="inside" height="50" src="inside.html"></iframe>
    <p><button onclick="document.querySelector('#outside').src='../outside.html'">加载上级目录网页</button></p>
    <iframe id="outside" height="50"></iframe>`
}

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
    const assets = !editor && current
    const condition = current ? `current/${entry}` : `split/${entry}${key}`
    const action = editor ? '在编辑器点击预览' : '在文件树右键选择用内置浏览器打开'
    const source = editor ? '源文件' : '终端'
    const back = `切回原${source}标签`
    const setup = editor ? '在文件树打开 HTML 源文件' : '找到文件树中的 HTML 文件'
    const steps = [setup, action, ...(current ? [back] : [])]
    const ids = [`M096/${condition}`]
    test(
      `M096-${id} · ${action}，在${destination}查看 HTML${assets ? '，加载上级目录样式和图标，拒绝内嵌上级目录网页' : ''}`,
      {
        annotation: [
          ...pointNotes(
            'M096',
            { [condition]: steps },
            assets
              ? {
                  M241: {
                    'assets/load': inspectStyle,
                    'assets/fetch': [inspectStyle, inspectRead],
                    'assets/frame': inspectFrame
                  }
                }
              : {}
          ),
          { type: '场景', description: `${action}，核对网页正文和原${source}。` },
          {
            type: '前提',
            description: `临时项目包含一份本地 HTML。${assets ? '同目录和上级目录各有可内嵌的网页。上级目录另有主题文件和图标，网页会尝试直接读取主题文件。' : ''}${start}。`
          },
          { type: '环境', description: '本机工作树' },
          {
            type: '范围',
            description: assets
              ? '核对网页位置、样式、图标、脚本读取限制、内嵌网页的目录限制和原终端。字体、音视频另验。'
              : '核对本地 HTML 的打开位置、原标签和工作树。远端文件及未保存内容另验。'
          }
        ]
      },
      async ({ workbenchPage: page, projects, electronApp }, info) => {
        const name = 'preview-source.html'
        const heading = `本地预览 ${randomUUID().slice(0, 8)}`
        const content = assets
          ? await localPreview(projects.A, heading)
          : `<meta charset="utf-8"><h1>${heading}</h1>`
        await writeFile(path.join(projects.A, name), content, {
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
          if (assets) {
            await proof.check(
              inspectStyle,
              '标题呈深绿色，项目图标已加载。',
              check.web,
              async () => {
                await expect
                  .poll(() =>
                    check.web.evaluate((guest: Electron.WebviewTag) =>
                      guest.executeJavaScript(
                        '[location.protocol, getComputedStyle(document.querySelector("h1")).color, document.images[0].naturalWidth, document.images[0].naturalHeight]'
                      )
                    )
                  )
                  .toEqual(['file:', 'rgb(14, 109, 97)', 37, 28])
                return '本机预览标题为深绿色，项目图标原始尺寸为 37 × 28 像素。'
              },
              ['M241/assets/load', 'M241/assets/fetch']
            )
            await proof.check(
              inspectRead,
              '样式已经显示，网页脚本却无法直接读取这份本机文件。',
              check.web,
              async () => {
                const readStatus = () =>
                  check.web.evaluate((guest: Electron.WebviewTag) =>
                    guest.executeJavaScript('document.querySelector("#read").textContent')
                  )
                await expect.poll(readStatus).toBe('网页读取主题文件被拒绝')
                return await readStatus()
              },
              ['M241/assets/fetch']
            )
            await proof.check(
              inspectFrame,
              '同目录正文可见，上级目录的子页面请求被浏览器拦截。',
              check.web,
              async () => {
                const contents = () =>
                  check.web.evaluate((guest: Electron.WebviewTag) =>
                    guest.executeJavaScript(`Array.from(document.querySelectorAll('iframe'),
                      frame => frame.checkVisibility() ? frame.dataset.content ?? '' : null)`)
                  )
                await expect.poll(contents).toEqual(['同目录内容', ''])
                const id = await check.web.evaluate((guest: Electron.WebviewTag) =>
                  guest.getWebContentsId()
                )
                // A cancelled subframe need not emit did-fail-load on the outer webview.
                // Pair Chromium's failure with this preview's exact document request.
                const error = await electronApp.evaluate(async ({ webContents }, id) => {
                  const guest = webContents.fromId(id)
                  if (guest?.getType() !== 'webview') {
                    throw new Error('本地预览已关闭')
                  }
                  const target = new URL('../outside.html', guest.getURL()).href
                  const channel = guest.debugger
                  const owned = !channel.isAttached()
                  if (owned) {
                    channel.attach()
                  }
                  let requestId: string | undefined
                  let finish!: (error: string) => void
                  const result = new Promise<string>((resolve) => {
                    finish = resolve
                  })
                  function observe(
                    _event: unknown,
                    method: string,
                    data: {
                      requestId?: string
                      request?: { url: string }
                      type?: string
                      errorText?: string
                    }
                  ) {
                    if (
                      method === 'Network.requestWillBeSent' &&
                      data.type === 'Document' &&
                      data.request?.url === target
                    ) {
                      requestId = data.requestId
                    } else if (requestId && data.requestId === requestId) {
                      if (method === 'Network.loadingFailed') {
                        finish(data.errorText ?? '加载失败，原因未知')
                      }
                      if (method === 'Network.loadingFinished') {
                        finish('上级目录网页已加载')
                      }
                    }
                  }
                  channel.on('message', observe)
                  const timer = setTimeout(
                    () => finish(requestId ? '未收到加载结果' : '未发出上级目录网页请求'),
                    5000
                  )
                  try {
                    await channel.sendCommand('Network.enable')
                    await guest.executeJavaScript('document.querySelector("button").click()')
                    return await result
                  } finally {
                    clearTimeout(timer)
                    channel.off('message', observe)
                    if (owned && channel.isAttached()) {
                      channel.detach()
                    }
                  }
                }, id)
                expect(error).toBe('net::ERR_BLOCKED_BY_CLIENT')
                expect(await contents()).toEqual(['同目录内容', ''])
                return `同目录正文仍为「同目录内容」，上级目录子页面被拦截（${error}）。`
              },
              ['M241/assets/frame']
            )
          }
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
