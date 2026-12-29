import { withBrowserDocument } from './browser-document'
import type { ElectronApplication, Locator, Page } from '@stablyai/playwright-test'
import { expect } from '../../e2e/app-fixtures/workbench-app'

type RefreshProbe = {
  web: Locator
  address: Locator
  url: string
  pageId: string
  requests: () => number
  read: () => Promise<string>
}

export async function withRefreshPage(
  page: Page,
  run: (probe: RefreshProbe) => Promise<void>,
  body = (n: number) => `文档 ${n}`
) {
  return withBrowserDocument(
    '/document',
    (n) => `<title>刷新测试</title><body style="height:95vh;font-size:40px">${body(n)}</body>`,
    async (url, requests) => {
      const tab = await page.evaluate((target) => {
        const s = window.__store!.getState()
        if (!s.activeWorktreeId) {
          throw new Error('没有活动工作树')
        }
        const browser = s.createBrowserTab(s.activeWorktreeId, target, {
          title: '刷新测试',
          activate: true
        })
        if (!browser?.activePageId) {
          throw new Error('未创建浏览器页')
        }
        return { id: browser.id, pageId: browser.activePageId }
      }, url)
      try {
        const pane = page.locator(`[data-browser-overlay-tab-id="${tab.id}"]`)
        // The guest is mounted in the workspace viewport beside the page chrome.
        const web = pane.locator('webview:visible')
        const address = pane.locator('[data-orca-browser-address-bar="true"]')
        const read = () =>
          web.evaluate(async (el: Electron.WebviewTag) => {
            try {
              const text: unknown = await el.executeJavaScript(
                "document.readyState === 'complete' ? document.body.innerText.trim() : ''"
              )
              return typeof text === 'string' ? text : ''
            } catch {
              // Chromium may detach the old document while expect.poll is reading it.
              return ''
            }
          })
        await run({ web, address, url, pageId: tab.pageId, requests, read })
      } finally {
        await page.evaluate((id) => window.__store!.getState().closeBrowserTab(id), tab.id)
      }
    }
  )
}

export async function pressGuestKey(
  app: ElectronApplication,
  web: Locator,
  url: string,
  key: string
) {
  await web.click()
  const id = await web.evaluate(async (guest: Electron.WebviewTag) => {
    if (!(await guest.executeJavaScript('document.hasFocus()'))) {
      throw new Error('网页未获焦点')
    }
    return guest.getWebContentsId()
  })
  const events = await app.evaluate(
    async ({ webContents }, { id, url, key }) => {
      const guest = webContents.fromId(id)
      if (guest?.getType() !== 'webview' || guest.getURL() !== url) {
        throw new Error('目标网页身份不符')
      }
      const modifiers: Electron.KeyboardInputEvent['modifiers'] =
        key === 'F5' ? [] : [process.platform === 'darwin' ? 'meta' : 'control']
      const events: string[] = []
      let finish!: () => void
      const pressed = new Promise<void>((resolve) => {
        finish = resolve
      })
      const record = (_event: Electron.Event, input: Electron.Input) => {
        if (input.type !== 'keyDown' || input.key.toLowerCase() !== key.toLowerCase()) {
          return
        }
        // The shortcut is consumed on keyDown. A navigation can start before
        // Electron reports keyUp, so observe delivery at the dispatch boundary.
        const mac = process.platform === 'darwin'
        const exact =
          input.meta === (mac && key === 'R') &&
          input.control === (!mac && key === 'R') &&
          !input.shift &&
          !input.alt
        events.push(exact ? input.type : '修饰键不符')
        finish()
      }
      guest.on('before-input-event', record)
      const timer = setTimeout(finish, 5000)
      try {
        guest.sendInputEvent({ type: 'keyDown', keyCode: key, modifiers })
        guest.sendInputEvent({ type: 'keyUp', keyCode: key, modifiers })
        await pressed
        return events
      } finally {
        clearTimeout(timer)
        guest.removeListener('before-input-event', record)
      }
    },
    { id, url, key }
  )
  expect(events, '目标网页须收到正确的快捷键').toEqual(['keyDown'])
  return events
}

export function observeReload(page: Page) {
  return page.evaluateHandle(() => {
    const commands: string[] = []
    const normal = window.api.ui.onReloadBrowserPage(({ browserPageId }) =>
      commands.push(`普通刷新 ${browserPageId}`)
    )
    const hard = window.api.ui.onHardReloadBrowserPage(({ browserPageId }) =>
      commands.push(`强制刷新 ${browserPageId}`)
    )
    return {
      commands,
      close: () => {
        normal()
        hard()
      }
    }
  })
}
