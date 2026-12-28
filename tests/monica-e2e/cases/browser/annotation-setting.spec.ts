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

const disable = '关闭独立批注按钮'
const immediate = '回到原网页检查工具菜单'
const persisted = '重启后复查开关'
const reopened = '重启后重新打开网页工具菜单'
const ids = ['M102/toggle/disable']

test(
  'M102-01 · 关闭独立批注按钮后立即恢复三合一菜单，重启后保留选择',
  {
    annotation: [
      ...pointNotes('M102', { 'toggle/disable': [disable, immediate, persisted, reopened] }),
      { type: '场景', description: '在网页上确认独立按钮存在，再改设置并正常重启。' },
      { type: '前提', description: '使用隔离配置、本机项目和回环网页，工具栏有足够空间。' },
      { type: '环境', description: '本机工作树' },
      {
        type: '范围',
        description:
          '直接进入设置页，核对菜单选项和保存值。未验设置导航、抓取和绘制，未比较 Orca 默认值。'
      }
    ]
  },
  async ({ shell }, info) => {
    for (const restart of [false, true]) {
      const page = restart ? await shell.restart() : shell.page
      const proof = await evidence(page, info)
      try {
        await withRefreshPage(page, async ({ web, read, pageId, url, requests }) => {
          await expect.poll(read).toBe('文档 1')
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
            expect(await read()).toBe('文档 1')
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
        })
      } finally {
        await proof.close()
      }
    }
  }
)
