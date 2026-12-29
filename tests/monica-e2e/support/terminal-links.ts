import type { Page } from '@playwright/test'
import { ensureTerminalVisible } from '../../e2e/desktop/renderer-probes/store'
import { waitForActivePaneHookDescriptor } from '../../e2e/terminal/input/terminal-active-pane'

export async function terminalLinks(page: Page, urls: string[]) {
  await ensureTerminalVisible(page)
  const { paneKey } = await waitForActivePaneHookDescriptor(page)
  const [tab] = paneKey.split(':')
  await page.evaluate(
    async ({ tab, urls }) => {
      await window.__store!.getState().updateSettingsOrThrow({
        openLinksInApp: false,
        terminalLinkClickBehavior: 'actions'
      })
      const term = window.__paneManagers!.get(tab)!.getActivePane()!.terminal
      await new Promise<void>((resolve) => term.write(`\r\n${urls.join('\r\n')}\r\n`, resolve))
    },
    { tab, urls }
  )
  const click = async (url: string, alt = false) => {
    const position = await page.evaluate(
      ({ tab, url }) => {
        const term = window.__paneManagers!.get(tab)!.getActivePane()!.terminal
        const screen = term.element!.querySelector('.xterm-screen')!.getBoundingClientRect()
        const buffer = term.buffer.active
        for (let row = 0; row < term.rows; row++) {
          if (buffer.getLine(buffer.viewportY + row)?.translateToString(true) === url) {
            return {
              x: screen.left + (screen.width * 10.5) / term.cols,
              y: screen.top + (screen.height * (row + 0.5)) / term.rows
            }
          }
        }
        throw new Error('终端可见区域内缺少完整网址')
      },
      { tab, url }
    )
    if (alt) {
      await page.keyboard.down('Alt')
    }
    try {
      await page.mouse.click(position.x, position.y)
    } finally {
      if (alt) {
        await page.keyboard.up('Alt')
      }
    }
  }

  return click
}
