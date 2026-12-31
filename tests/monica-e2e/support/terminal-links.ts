import { expect } from '../../e2e/app-fixtures/workbench-app'
import { nodeTerminalCommand } from '../../e2e/terminal/input/terminal-node-command'
import { execInTerminal } from '../../e2e/terminal/layout/terminal-pane-operations'
import { waitForActivePanePtyId } from '../../e2e/terminal/input/terminal'
import { waitForPtyShellEcho } from '../../e2e/terminal/lifecycle/terminal-pty-readiness'
import type { Page } from '@playwright/test'
import { ensureTerminalVisible } from '../../e2e/desktop/renderer-probes/store'
import { waitForActivePaneHookDescriptor } from '../../e2e/terminal/input/terminal-active-pane'

export async function terminalLinks(page: Page, urls: string[]) {
  await ensureTerminalVisible(page)
  // Windows may clear xterm when the shell attaches, even after the pane is visible.
  const pty = await waitForActivePanePtyId(page)
  await waitForPtyShellEcho(page, pty, 20000)
  const { paneKey } = await waitForActivePaneHookDescriptor(page)
  const [tab] = paneKey.split(':')
  await page.evaluate(() =>
    window.__store!.getState().updateSettingsOrThrow({
      openLinksInApp: false,
      terminalLinkActionPopoverEnabled: true,
      terminalLinkClickBehavior: 'actions'
    })
  )
  // Let the shell output the lines. Its prompt redraw can overwrite text injected into xterm.
  const encoded = Buffer.from(urls.join('\n'), 'utf8').toString('base64')
  await execInTerminal(
    page,
    pty,
    nodeTerminalCommand(['-e', `console.log(Buffer.from('${encoded}', 'base64').toString('utf8'))`])
  )
  const locate = (url: string) =>
    page.evaluate(
      ({ tab, url, pty }) => {
        const pane = window.__paneManagers?.get(tab)?.getActivePane()
        if (!pane || pane.container.dataset.ptyId !== pty) {
          return null
        }
        const term = pane.terminal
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
        return null
      },
      { tab, url, pty }
    )
  await expect
    .poll(async () => (await Promise.all(urls.map(locate))).every(Boolean), {
      timeout: 15000,
      message: '原终端应已输出每一行网址'
    })
    .toBe(true)
  const click = async (url: string, alt = false) => {
    const position = await locate(url)
    if (!position) {
      throw new Error('原终端可见区域内缺少完整网址')
    }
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
