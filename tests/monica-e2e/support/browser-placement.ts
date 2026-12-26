import { randomUUID } from 'node:crypto'
import { withBrowserDocument } from './browser-document'
import type { Page } from '@playwright/test'
import { expect } from '../../e2e/app-fixtures/workbench-app'
import { projectTest } from './project-links'

export const test = projectTest.extend<{ manual: { url: string; heading: string } }>({
  manual: async ({ projects }, provideFixture) => {
    const heading = `项目手册 ${randomUUID().slice(0, 8)}`
    expect(projects.A).not.toBe(projects.B)
    await withBrowserDocument(
      '/manual',
      () => `<title>项目手册</title><h1>${heading}</h1>`,
      (url) => provideFixture({ url, heading })
    )
  }
})

async function snapshot(page: Page) {
  return page.evaluate(() => {
    const state = window.__store!.getState()
    const tree = state.activeWorktreeId
    if (!tree) {
      throw new Error('未选工作树')
    }
    return {
      tree,
      active: state.activeGroupIdByWorktree[tree],
      groups: state.groupsByWorktree[tree] ?? [],
      layout: state.layoutByWorktree[tree],
      tabs: state.unifiedTabsByWorktree[tree] ?? [],
      placement: state.settings?.openLinksInAppPlacement,
      browsers: (state.browserTabsByWorktree[tree] ?? []).map((browser) => ({
        id: browser.id
      }))
    }
  })
}

export async function placement(page: Page, mode: 'current' | 'split' | 'reuse', url: string) {
  const trigger = page.getByRole('button', { name: /^(Quick Links|常用链接)[,，]/ })
  const panel = page.getByRole('dialog').filter({ hasText: /Quick Links|常用链接/ })
  const link = panel.getByText(url.slice('http://'.length), { exact: true })
  await expect.poll(async () => (await snapshot(page)).active).toBeTruthy()
  await trigger.click()
  await panel.getByRole('button', { name: /^(Add|添加|新增)$/ }).click()
  await panel.getByPlaceholder(/^(Name|名称)$/).fill('项目手册')
  await panel.getByPlaceholder('https://example.com').fill(url)
  await panel.getByRole('button', { name: /^(Save|保存)$/ }).click()
  await expect(link).toBeVisible()
  // The popover prevents autofocus, so Escape may go to the terminal instead.
  await trigger.click()
  await expect(panel).toBeHidden()

  const initial = await snapshot(page)
  const left = initial.active
  if (!left) {
    throw new Error('没有活动窗格')
  }
  const right = await page.evaluate(
    async ({ tree, left, mode }) => {
      const store = window.__store!
      await store.getState().updateSettingsOrThrow({
        openLinksInAppPlacement: mode === 'current' ? 'tab' : 'split',
        openLinksAndPreviewsInSideTab: mode !== 'current'
      })
      if (mode !== 'reuse') {
        return null
      }
      const id = store.getState().createEmptySplitGroup(tree, left, 'right', { landing: true })
      if (!id) {
        throw new Error('无法创建空白右窗格')
      }
      store.getState().focusGroup(tree, left)
      return id
    },
    { tree: initial.tree, left, mode }
  )
  const pane = (id: string) => page.locator(`[data-tab-group-body-id="${id}"]`)
  const web = page.locator('[data-browser-overlay-tab-id] webview:visible')
  const horizontal = (id: string) => ({
    direction: 'horizontal',
    first: { groupId: left },
    second: { groupId: id }
  })

  async function baseline() {
    const state = await snapshot(page)
    expect(state.tree).toBe(initial.tree)
    expect(state.active).toBe(left)
    expect(state.placement).toBe(mode === 'current' ? 'tab' : 'split')
    expect(state.browsers).toHaveLength(0)
    expect(state.groups).toHaveLength(right ? 2 : 1)
    const source = state.groups.find((g) => g.id === left)!
    expect(source.activeTabId).toBeTruthy()
    expect(source.activeTabId).toBe(original)
    expect(state.tabs).toContainEqual(
      expect.objectContaining({
        id: source.activeTabId,
        groupId: left,
        contentType: 'terminal'
      })
    )
    if (right) {
      expect(state.layout).toMatchObject(horizontal(right))
      expect(state.groups.find((g) => g.id === right)).toMatchObject({
        activeTabId: null,
        tabOrder: []
      })
      expect(state.tabs.filter((tab) => tab.groupId === right)).toHaveLength(0)
      await expect(pane(right)).toBeVisible()
    }
    return source
  }

  const original = initial.groups.find((g) => g.id === left)?.activeTabId
  const terminalId = initial.tabs.find(
    (t) => t.id === original && t.contentType === 'terminal'
  )?.entityId
  if (!terminalId) {
    throw new Error('源窗格没有活动终端')
  }
  const terminal = page.locator(`[data-tab-id="${terminalId}"]`)
  return {
    panel,
    web,
    terminal,
    async returnToTerminal() {
      await terminal.click()
      await expect(web).toBeHidden()
      const state = await snapshot(page)
      expect(state.tree).toBe(initial.tree)
      expect(state.groups).toHaveLength(1)
      expect(state.groups[0]).toMatchObject({ id: left, activeTabId: original })
      await expect(pane(left).locator('[data-active-content-type="terminal"]')).toBeAttached()
      return '原窗格已切回打开手册之前的终端，网页退出显示。'
    },
    async prepare() {
      await expect(pane(left)).toBeVisible()
      await expect(terminal).toBeVisible()
      await trigger.click()
      await expect(panel.getByText('项目手册', { exact: true })).toBeVisible()
      await expect(link).toBeVisible()
      await baseline()
      return `常用链接显示项目手册，打开方式为${mode === 'current' ? '当前窗格' : '分屏'}，${right ? '右窗格为空' : '只有一个窗格'}，源窗格选中终端。`
    },
    async open(heading: string) {
      const source = await baseline()
      await link.click()
      await expect(web).toBeVisible()
      if (await panel.isVisible()) {
        await trigger.click()
      }
      await expect(panel).toBeHidden()
      await expect
        .poll(() =>
          web.evaluate(async (guest: Electron.WebviewTag) => {
            try {
              return await guest.executeJavaScript(
                '[location.href, document.querySelector("h1")?.textContent]'
              )
            } catch {
              return null
            }
          })
        )
        .toEqual([url, heading])
      const state = await snapshot(page)
      expect(state.tree).toBe(initial.tree)
      expect(state.tabs).toContainEqual(
        expect.objectContaining({
          id: original,
          groupId: left,
          contentType: 'terminal',
          entityId: terminalId
        })
      )
      expect(state.browsers).toHaveLength(1)
      const [{ id }] = state.browsers
      await expect(page.locator(`[data-browser-overlay-tab-id="${id}"] webview`)).toBeVisible()
      expect(state.groups).toHaveLength(mode === 'current' ? 1 : 2)
      const tab = state.tabs.find((t) => t.contentType === 'browser' && t.entityId === id)!
      const destination = state.groups.find((g) => g.id === tab.groupId)!
      expect(destination.activeTabId).toBe(tab.id)
      expect(destination.tabOrder).toContain(tab.id)
      if (mode === 'current') {
        expect(destination.id).toBe(left)
        expect(destination.tabOrder).toContain(source.activeTabId)
      } else {
        expect(destination.id).not.toBe(left)
        if (right) {
          expect(destination.id).toBe(right)
        }
        expect(state.layout).toMatchObject(horizontal(destination.id))
        await expect(pane(left)).toBeVisible()
        await expect(
          page.locator(`[data-terminal-overlay-tab-id="${terminalId}"] .xterm-screen:visible`)
        ).toBeVisible()
        expect(state.groups.find((g) => g.id === left)).toMatchObject({
          activeTabId: source.activeTabId,
          tabOrder: source.tabOrder
        })
        const [a, b] = await Promise.all([pane(left).boundingBox(), web.boundingBox()])
        expect(b!.x).toBeGreaterThanOrEqual(a!.x + a!.width - 1)
      }
      return `原工作树共 ${state.groups.length} 个窗格，${destination.id === left ? '原窗格' : destination.id === right ? '原有右窗格' : '新增右窗格'}选中网页，正文显示「${heading}」。`
    }
  }
}
