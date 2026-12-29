import { randomUUID } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { Page } from '@playwright/test'
import { expect } from '../../e2e/app-fixtures/workbench-app'
import { ensureTerminalVisible } from '../../e2e/desktop/renderer-probes/store'
import { waitForActivePaneHookDescriptor } from '../../e2e/terminal/input/terminal-active-pane'
import { waitForActivePanePtyId } from '../../e2e/terminal/input/terminal'
import { execInTerminal } from '../../e2e/terminal/layout/terminal-pane-operations'
import { waitForPtyShellEcho } from '../../e2e/terminal/lifecycle/terminal-pty-readiness'

export async function setupTerminalFile(
  page: Page,
  repo: string,
  registerCleanup: (cleanup: () => Promise<void>) => void
) {
  await ensureTerminalVisible(page)
  const { paneKey, worktreeId } = await waitForActivePaneHookDescriptor(page)
  const [tabId] = paneKey.split(':')
  const pty = await waitForActivePanePtyId(page)
  await waitForPtyShellEcho(page, pty, 20000)
  const dir = await mkdtemp(path.join(repo, 'draft-'))
  registerCleanup(() => rm(dir, { recursive: true, force: true }))
  const name = 'report.txt'
  const file = path.join(dir, name)
  const relative = `./${path.basename(dir)}/${name}`
  await writeFile(file, `Report-${randomUUID().slice(0, 8)}`, { flag: 'wx' })
  await page.evaluate(async () => {
    await window.__store!.getState().updateSettingsOrThrow({
      terminalLinkClickBehavior: 'actions',
      terminalLinkActionPopoverEnabled: true,
      openLinksInAppPlacement: 'split',
      openLinksAndPreviewsInSideTab: true
    })
  })
  const read = () =>
    page.evaluate((tree) => {
      const state = window.__store!.getState()
      return {
        tree: state.activeWorktreeId,
        groups: state.groupsByWorktree[tree] ?? [],
        tabs: state.unifiedTabsByWorktree[tree] ?? [],
        files: state.openFiles
          .filter((f) => f.worktreeId === tree)
          .map((f) => ({ id: f.id, path: f.filePath })),
        placement: state.settings?.openLinksInAppPlacement
      }
    }, worktreeId)
  const initial = await read()
  const source = initial.tabs.find((t) => t.contentType === 'terminal' && t.entityId === tabId)!
  const pane = page.locator(`[data-tab-group-body-id="${source.groupId}"]`)
  const screen = page.locator(`[data-terminal-overlay-tab-id="${tabId}"] .xterm-screen:visible`)
  const menu = page.locator('[data-link-action-popover]')
  const action = menu.getByRole('button', { name: /^(Open in new tab|在新标签页中打开)$/i })
  const editor = pane.locator('.monaco-editor:visible .view-lines')
  const terminalTab = page.locator(`[data-tab-id="${tabId}"]`)

  // Only target the shell's output line. The echoed command also contains the path.
  const output = () =>
    page.evaluate(
      ({ tabId, pty, relative }) => {
        const pane = window.__paneManagers?.get(tabId)?.getActivePane?.()
        if (!pane || pane.container.dataset.ptyId !== pty) {
          return null
        }
        const { rows, cols, buffer } = pane.terminal
        const rect = pane.container.querySelector('.xterm-screen')!.getBoundingClientRect()
        for (let row = rows - 1; row >= 0; row--) {
          const line = buffer.active.getLine(buffer.active.viewportY + row)?.translateToString(true)
          if (line === relative) {
            return {
              line,
              x: rect.left + (rect.width * (relative.length - 5.5)) / cols,
              y: rect.top + (rect.height * (row + 0.5)) / rows
            }
          }
        }
        return null
      },
      { tabId, pty, relative }
    )

  return {
    screen,
    menu,
    editor,
    async baseline() {
      expect(initial.tree).toBe(worktreeId)
      expect(initial.placement).toBe('split')
      expect(initial.groups).toMatchObject([{ id: source.groupId, activeTabId: source.id }])
      expect(initial.files).toHaveLength(0)
      await expect(screen).toBeVisible()
      await execInTerminal(page, pty, `echo ${relative}`)
      await expect.poll(output).toBeTruthy()
      return `链接偏好为分屏，原终端输出 ${(await output())!.line}。`
    },
    async inspect() {
      const hit = (await output())!
      // xterm resolves file links asynchronously after the pointer reaches the output.
      await page.mouse.move(hit.x, hit.y)
      const tooltip = page.locator(`[data-terminal-overlay-tab-id="${tabId}"] .pane-link-tooltip`)
      await expect(tooltip).toBeVisible()
      await expect(tooltip).toContainText(name)
      await page.mouse.click(hit.x, hit.y)
      await expect(menu.locator('[data-terminal-link-destination]')).toContainText(name)
      await expect(action).toBeVisible()
      const icon = action.locator('svg.lucide-panel-right')
      await expect(icon).toBeVisible()
      return `文件菜单「${await action.innerText()}」显示图标 ${await icon.getAttribute('class')}。`
    },
    async open() {
      await action.click()
      await expect(menu).toBeHidden()
      const text = await readFile(file, 'utf8')
      await expect(pane.locator('.editor-header-path:visible')).toContainText(name)
      await expect(editor).toHaveText(text, { timeout: 20000 })
      await expect(terminalTab).toBeVisible()
      const state = await read()
      expect(state.tree).toBe(worktreeId)
      expect(state.groups).toHaveLength(1)
      expect(state.files).toHaveLength(1)
      expect(path.normalize(state.files[0].path)).toBe(path.normalize(file))
      const opened = state.tabs.find(
        (t) => t.contentType === 'editor' && t.entityId === state.files[0].id
      )!
      expect(initial.tabs.map((t) => t.id)).not.toContain(opened.id)
      expect(opened.groupId).toBe(source.groupId)
      expect(state.groups[0]).toMatchObject({
        id: source.groupId,
        activeTabId: opened.id,
        tabOrder: expect.arrayContaining([source.id, opened.id])
      })
      return `共 ${state.groups.length} 个窗格，原终端旁新增编辑器标签，正文为「${await editor.innerText()}」。`
    },
    async restore() {
      await terminalTab.click()
      await expect(screen).toBeVisible()
      await expect.poll(output).toBeTruthy()
      const state = await read()
      expect(state.groups).toMatchObject([{ id: source.groupId, activeTabId: source.id }])
      expect(state.files).toHaveLength(1)
      const tab = state.tabs.find((t) => t.entityId === state.files[0].id)!
      expect(state.groups[0].tabOrder).toContain(tab.id)
      return `原终端会话仍显示 ${(await output())!.line}，同窗格保留文件标签。`
    }
  }
}
