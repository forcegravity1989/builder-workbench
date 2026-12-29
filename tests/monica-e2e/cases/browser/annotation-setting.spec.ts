import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { attachRepoAndOpenTerminal } from '../../../e2e/desktop/electron-fixtures/orca-restart'
import { projectTest } from '../../support/project-links'
import { evidence } from '../../support/evidence'
import { pointNotes } from '../../support/point-notes'
import { withRefreshPage } from '../../support/refresh'
import { withRestart, type RestartShell } from '../../support/restart'

const test = projectTest.extend<{ shell: RestartShell }>({
  shell: async ({ projects }, provideFixture, info) => {
    await withRestart(info, async (shell) => {
      await attachRepoAndOpenTerminal(shell.page, projects.A)
      await provideFixture(shell)
    })
  },
  workbenchPage: async ({ shell }, provideFixture) => provideFixture(shell.page)
})

const enter = '单击独立批注按钮'
const write = '点选正文并输入批注草稿'
const dismiss = '按 Esc 收起批注框'
const compare = '点选对照段落查看草稿'
const reopen = '再次点选原来的正文'
const exit = '收起编辑框并单击独立按钮退出'
const disable = '关闭独立批注按钮'
const immediate = '回到原网页检查工具菜单'
const persisted = '重启后复查开关'
const reopened = '重启后重新打开网页工具菜单'
const ids = ['M102/toggle/disable']

test(
  'M102-01 · 重选正文找回批注草稿，退出并关闭独立按钮后重启仍用三合一菜单',
  {
    annotation: [
      ...pointNotes(
        'M102',
        {
          'toggle/disable': [disable, immediate, persisted, reopened],
          'tools/annotate': [enter, exit]
        },
        { M103: { 'draft/text': [write, dismiss, compare, reopen] } }
      ),
      { type: '场景', description: '在同一次批注中重选原元素核对文字，再退出、改设置并正常重启。' },
      { type: '前提', description: '使用隔离配置、本机项目和回环网页，工具栏有足够空间。' },
      { type: '环境', description: '本机工作树' },
      {
        type: '范围',
        description:
          '直接进入设置页，核对菜单选项和保存值。未验贴图、设置导航、抓取和绘制，未比较 Orca 默认值。'
      }
    ]
  },
  async ({ shell }, info) => {
    for (const restart of [false, true]) {
      const page = restart ? await shell.restart() : shell.page
      const proof = await evidence(page, info)
      try {
        await withRefreshPage(
          page,
          async ({ web, read, pageId, url, requests }) => {
            await expect.poll(read).toBe('文档 1\n对照段落')
            const pane = page.locator('[data-browser-overlay-tab-id]').filter({
              has: page.locator(`[data-browser-page-pane-id="${pageId}"]:visible`)
            })
            const identity = () =>
              web.evaluate(async (guest: Electron.WebviewTag) => ({
                id: guest.getWebContentsId(),
                url: guest.getURL(),
                started: await guest.executeJavaScript('performance.timeOrigin')
              }))
            const original = await identity()
            expect(original.url).toBe(url)
            expect(original.id).toBeGreaterThan(0)
            expect(original.started).toBeGreaterThan(0)
            const verifyDocument = async () => {
              await expect(web).toBeVisible()
              await expect(pane).toBeVisible()
              expect(await identity()).toEqual(original)
              expect(await read()).toBe('文档 1\n对照段落')
              expect(requests()).toBe(1)
            }
            const shortcut = pane.locator('[data-browser-standalone-annotate-button]')
            const combined = pane.getByRole('button', {
              name: /^(注释、抓取或绘制|Annotate, grab or draw)$/i
            })
            if (!restart) {
              await proof.check(
                '查看原网页工具栏',
                '独立批注和组合工具同时可见。',
                pane,
                async () => {
                  await expect(shortcut).toBeVisible()
                  await expect(combined).toBeVisible()
                  return '本页有独立批注和组合工具两个入口。'
                }
              )
              const input = page.locator('#browser-annotation-comment')
              const card = page.getByRole('dialog').filter({ has: input })
              const palette = pane.locator('[data-browser-annotate-palette]')
              const awaiting = () =>
                web.evaluate((guest: Electron.WebviewTag) =>
                  guest.executeJavaScript(
                    "!!document.getElementById('__orca-grab-host')?.hasAttribute('data-orca-grab-awaiting')"
                  )
                )
              const pick = async (y = 30) => {
                await expect.poll(awaiting).toBe(true)
                const zoom = await web.evaluate((guest: Electron.WebviewTag) =>
                  guest.getZoomFactor()
                )
                await web.click({ position: { x: 35 * zoom, y: y * zoom } })
                await expect(input).toBeVisible()
                const target = y === 30 ? '文档 1' : '对照段落'
                await expect(card.getByText(target, { exact: true })).toBeVisible()
              }
              const note = '请再核对这段正文'
              const toolIds = ['M102/tools/annotate']
              const draftIds = ['M103/draft/text']
              await proof.check(
                enter,
                '网页进入等待点选的状态。',
                palette,
                async () => {
                  await expect(shortcut).toHaveAttribute('aria-pressed', 'false')
                  await expect.poll(awaiting).toBe(false)
                  await shortcut.click()
                  await expect(shortcut).toHaveAttribute('aria-pressed', 'true')
                  await expect(palette).toBeVisible()
                  await expect.poll(awaiting).toBe(true)
                  return '独立按钮已按下，网页正在等待点选。'
                },
                toolIds
              )
              await proof.check(
                write,
                '新批注框从空白变为刚输入的文字。',
                card,
                async () => {
                  await pick()
                  await expect(input).toHaveValue('')
                  await input.fill(note)
                  await expect(input).toHaveValue(note)
                  return await input.inputValue()
                },
                draftIds
              )
              const cancel = async () => {
                await input.press('Escape')
                await expect(input).toHaveCount(0)
                await expect(shortcut).toHaveAttribute('aria-pressed', 'true')
                await expect.poll(awaiting).toBe(true)
              }
              await proof.check(
                dismiss,
                '编辑框关闭，网页仍等待点选。',
                palette,
                async () => {
                  await cancel()
                  return '原编辑框已移除，仍处于批注模式。'
                },
                draftIds
              )
              await proof.check(
                compare,
                '对照段落的批注框为空，没有带入原文的草稿。',
                card,
                async () => {
                  await pick(94)
                  await expect(input).toHaveValue('')
                  return '对照段落的草稿为空。'
                },
                draftIds
              )
              await cancel()
              await proof.check(
                reopen,
                '同一网页原位置新开的批注框恢复刚才未保存的文字。',
                card,
                async () => {
                  await verifyDocument()
                  await pick()
                  await expect(input).toHaveValue(note)
                  return await input.inputValue()
                },
                draftIds
              )
              await proof.check(
                exit,
                '工具面板消失，网页停止等待点选。',
                shortcut,
                async () => {
                  await cancel()
                  await shortcut.click()
                  await expect(shortcut).toHaveAttribute('aria-pressed', 'false')
                  await expect(palette).toBeHidden()
                  await expect.poll(awaiting).toBe(false)
                  await verifyDocument()
                  return '独立按钮已松开，工具面板关闭，原网页不再等待点选。'
                },
                toolIds
              )
            }
            await page.evaluate(() => {
              const state = window.__store!.getState()
              state.openSettingsTarget({ pane: 'browser', repoId: null })
              state.openSettingsPage()
            })
            const toggle = page.getByRole('switch', {
              name: /独立显示「注释页面元素」快捷按钮|Standalone annotate button/i
            })
            await proof.check(
              restart ? persisted : disable,
              '界面开关和主进程保存值均为关闭。',
              toggle,
              async () => {
                if (!restart) {
                  await expect(toggle).toHaveAttribute('aria-checked', 'true')
                  await toggle.click()
                }
                await expect(toggle).toHaveAttribute('aria-checked', 'false')
                await expect
                  .poll(() =>
                    page.evaluate(
                      async () => (await window.api.settings.get()).browserStandaloneAnnotateButton
                    )
                  )
                  .toBe(false)
                return '界面开关为关闭，主进程读回关闭。'
              },
              ids
            )
            await page.evaluate(() => window.__store!.getState().closeSettingsPage())
            await expect(toggle).toBeHidden()
            const item = (name: RegExp) => page.getByRole('menuitemcheckbox', { name })
            const annotate = item(/注释页面元素|Annotate page element/i)
            const menu = page.getByRole('menu').filter({ has: annotate })
            await proof.check(
              restart ? reopened : immediate,
              '独立按钮消失，组合菜单中的批注、抓取和绘制均可用。',
              menu,
              async () => {
                await verifyDocument()
                await expect(combined).toBeVisible()
                await expect(shortcut).toBeHidden()
                await combined.click({ button: 'right' })
                for (const option of [
                  annotate,
                  item(/抓取页面元素|Grab page element/i),
                  item(/在截图上绘制|Draw on screenshot/i)
                ]) {
                  await expect(option).toBeVisible()
                  await expect(option).toBeEnabled()
                }
                await verifyDocument()
                return '当前进程内网页身份和首次加载时间未变，仅一次文档请求。独立按钮已隐藏，组合菜单有三个可用选项。'
              },
              ids
            )
            await page.keyboard.press('Escape')
            await expect(menu).toBeHidden()
          },
          (n) =>
            `<div id="original" style="height:64px">文档 ${n}</div><div id="other" style="height:64px">对照段落</div>`
        )
      } finally {
        await proof.close()
      }
    }
  }
)
