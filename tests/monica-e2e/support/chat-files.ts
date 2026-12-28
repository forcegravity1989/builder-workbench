import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import type { Page } from '@playwright/test'
import {
  claudeTranscriptLines,
  enableNativeChatSetting,
  seedClaudeProviderSession,
  toggleTerminalTabToChatView
} from '../../e2e/agents/session-fixtures/native-chat-transcript-fixture'
import { expect } from '../../e2e/app-fixtures/workbench-app'
import { ensureTerminalVisible } from '../../e2e/desktop/renderer-probes/store'
import { waitForActivePaneHookDescriptor } from '../../e2e/terminal/input/terminal-active-pane'

async function snapshot(page: Page, tree: string) {
  return page.evaluate((tree) => {
    const s = window.__store!.getState()
    return {
      tree: s.activeWorktreeId,
      groups: s.groupsByWorktree[tree] ?? [],
      layout: s.layoutByWorktree[tree],
      tabs: s.unifiedTabsByWorktree[tree] ?? [],
      browsers: (s.browserTabsByWorktree[tree] ?? []).map((b) => b.id),
      files: s.openFiles
        .filter((f) => f.worktreeId === tree)
        .map((f) => ({
          id: f.id,
          path: f.filePath,
          mode: f.mode
        })),
      placement: s.settings?.openLinksInAppPlacement,
      inApp: s.settings?.openLinksInApp
    }
  }, tree)
}

export async function setupChatFile(
  page: Page,
  repo: string,
  html: boolean,
  split: boolean,
  registerCleanup: (cleanup: () => Promise<void>) => void,
  initialPlacement = false
) {
  await ensureTerminalVisible(page)
  const { paneKey, worktreeId } = await waitForActivePaneHookDescriptor(page)
  const [tabId] = paneKey.split(':')
  const sessionId = randomUUID()
  const name = html ? 'report.html' : 'report.md'
  const heading = `正式稿-${sessionId.slice(0, 8)}`
  const scratch = await mkdtemp(path.join(repo, 'chat-files-'))
  registerCleanup(() => rm(scratch, { recursive: true, force: true }))
  const folder = path.join(scratch, 'final')
  const file = path.join(folder, name)
  const url = pathToFileURL(file).href
  const transcriptPath = path.join(folder, `${sessionId}.jsonl`)
  const content = (title: string) =>
    html ? `<meta charset="utf-8"><h1>${title}</h1>` : `# ${title}\n`
  await mkdir(folder)
  await writeFile(path.join(scratch, name), content('旧稿'), { flag: 'wx' })
  await writeFile(file, content(heading), { flag: 'wx' })
  await writeFile(
    transcriptPath,
    claudeTranscriptLines({
      sessionId,
      userText: '请给出正式稿的链接。',
      assistantText: `[查看正式稿](${url})`
    }),
    { flag: 'wx' }
  )
  await enableNativeChatSetting(page)
  await page.evaluate(
    async ({ split, initialPlacement }) => {
      await window.__store!.getState().updateSettingsOrThrow({
        openLinksInApp: false,
        terminalLinkClickBehavior: 'actions',
        ...(initialPlacement
          ? {}
          : {
              openLinksInAppPlacement: split ? ('split' as const) : ('tab' as const),
              openLinksAndPreviewsInSideTab: split
            })
      })
    },
    { split, initialPlacement }
  )
  await seedClaudeProviderSession(page, { paneKey, worktreeId, sessionId, transcriptPath })
  await toggleTerminalTabToChatView(page, { tabId, worktreeId })

  // The terminal overlay is anchored to its group's body, outside the body's DOM subtree.
  const chat = page.locator(`[data-terminal-overlay-tab-id="${tabId}"] [data-native-chat-window]`)
  const link = chat.locator('a').filter({ hasText: '查看正式稿' })
  const menu = page.locator('[data-link-action-popover]')
  const actions = menu.locator('button span[title]')
  const primary = actions.first()
  const browserLabel = /^(Orca|Monica) ?(浏览器|Browser)$/
  const editorLabel = /^(Open file|打开文件)$/i
  const pane = (id: string) => page.locator(`[data-tab-group-body-id="${id}"]`)
  const web = page.locator('[data-browser-overlay-tab-id] webview:visible')
  const editor = page.locator('.editor-header-path:visible').filter({ hasText: name })
  const read = () => snapshot(page, worktreeId)
  await expect(link).toBeVisible({ timeout: 30000 })
  const initial = await read()
  const source = initial.tabs.find(
    (tab) => tab.entityId === tabId && tab.contentType === 'terminal'
  )!
  const left = source.groupId

  async function checkSourcePane() {
    await expect(pane(left)).toBeVisible()
    expect((await read()).groups.find((group) => group.id === left)?.activeTabId).toBe(source.id)
    await expect(link).toBeVisible()
    await expect
      .poll(
        async () => {
          const body = await pane(left).boundingBox()
          const anchor = await link.boundingBox()
          if (!body || !anchor) {
            return false
          }
          const x = anchor.x + anchor.width / 2
          const y = anchor.y + anchor.height / 2
          return x >= body.x && x < body.x + body.width && y >= body.y && y < body.y + body.height
        },
        { message: '原聊天链接应显示在来源窗格内' }
      )
      .toBe(true)
  }

  return {
    link,
    menu,
    target: html ? web : editor,
    async returnToChat() {
      await page.locator(`[data-tab-id="${tabId}"]`).click()
      await checkSourcePane()
      const restored = await read()
      expect(restored.tree).toBe(worktreeId)
      expect(restored.groups).toMatchObject([{ id: left, activeTabId: source.id }])
      return `原聊天再次显示「${await link.innerText()}」。`
    },
    async baseline() {
      await checkSourcePane()
      expect(initial.tree).toBe(worktreeId)
      expect(initial.groups).toMatchObject([{ id: left, activeTabId: source.id }])
      expect(initial.browsers).toHaveLength(0)
      expect(initial.files).toHaveLength(0)
      expect(initial.placement).toBe(split ? 'split' : 'tab')
      expect(initial.inApp).toBe(false)
      return `原窗格显示聊天链接「${await link.innerText()}」，展示位置为${
        initial.placement === 'tab' ? '当前窗格' : '分屏'
      }，普通外链使用系统浏览器。`
    },
    async inspectMenu() {
      await link.click()
      await expect(menu).toBeVisible()
      await expect(menu.locator('[data-terminal-link-destination]')).toContainText(name)
      await expect(primary).toHaveText(html ? browserLabel : editorLabel)
      if (html) {
        await expect(actions.nth(1)).toHaveText(/^(System Browser|系统浏览器)$/i)
      }
      return `文件操作依次为「${(await actions.allTextContents()).join('、')}」。`
    },
    async open() {
      await primary.filter({ hasText: html ? browserLabel : editorLabel }).click()
      await expect(menu).toBeHidden()
      if (html) {
        await expect(web).toBeVisible({ timeout: 20000 })
        await expect
          .poll(() =>
            web.evaluate(async (guest: Electron.WebviewTag) => {
              try {
                return await guest.executeJavaScript('document.querySelector("h1")?.textContent')
              } catch {
                return null
              }
            })
          )
          .toBe(heading)
      } else {
        await expect(editor).toBeVisible({ timeout: 20000 })
        await expect(
          page
            .locator('.rich-markdown-editor:visible, .monaco-editor:visible .view-lines')
            .filter({ hasText: heading })
            .first()
        ).toBeVisible()
      }
      const state = await read()
      expect(state.tree).toBe(worktreeId)
      expect(state.groups).toHaveLength(split ? 2 : 1)
      expect(state.browsers).toHaveLength(html ? 1 : 0)
      expect(state.files).toHaveLength(html ? 0 : 1)
      if (html) {
        await expect(
          page.locator(`[data-browser-overlay-tab-id="${state.browsers[0]}"] webview`)
        ).toBeVisible()
      } else {
        expect(path.normalize(state.files[0].path)).toBe(path.normalize(file))
        expect(state.files[0].mode).toBe('edit')
      }
      const entity = html ? state.browsers[0] : state.files[0].id
      const tab = state.tabs.find(
        (t) => t.entityId === entity && t.contentType === (html ? 'browser' : 'editor')
      )!
      const group = state.groups.find((g) => g.id === tab.groupId)!
      if (!html) {
        await expect(pane(group.id).locator('.editor-header-path:visible')).toContainText(name)
      }
      expect(group.activeTabId).toBe(tab.id)
      expect(group.tabOrder).toContain(tab.id)
      if (split) {
        expect(group.id).not.toBe(left)
        expect(state.layout).toMatchObject({
          direction: 'horizontal',
          first: { groupId: left },
          second: { groupId: group.id }
        })
        expect(state.groups.find((g) => g.id === left)?.activeTabId).toBe(source.id)
        await checkSourcePane()
        const box = await pane(left).boundingBox()
        expect((await pane(group.id).boundingBox())!.x).toBeGreaterThanOrEqual(
          box!.x + box!.width - 1
        )
      } else {
        expect(group.id).toBe(left)
        expect(group.tabOrder).toContain(source.id)
        await expect(link).toBeHidden()
      }
      return `共 ${state.groups.length} 个窗格，${group.id === left ? '原窗格' : '右窗格'}打开${
        tab.contentType
      }，正文已匹配「${heading}」。`
    }
  }
}
