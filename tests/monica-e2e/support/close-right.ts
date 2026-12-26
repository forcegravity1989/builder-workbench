import type { BrowserPageAnnotation } from '../../../src/shared/browser/element-grab/browser-grab-types'
import type { Page } from '@playwright/test'
import { expect } from '../../e2e/app-fixtures/workbench-app'
import {
  ensureTerminalVisible,
  waitForActiveWorktree
} from '../../e2e/desktop/renderer-probes/store'

export async function tabMenu(page: Page) {
  await ensureTerminalVisible(page)
  const tree = await waitForActiveWorktree(page)
  const terminal = await page.evaluate((tree) => {
    const state = window.__store!.getState()
    const tab = state.unifiedTabsByWorktree[tree]?.find(
      (t) => t.contentType === 'terminal' && t.entityId === state.activeTabId
    )
    if (!tab) {
      throw new Error('没有活动终端标签')
    }
    return tab
  }, tree)
  const strip = page.locator(`[data-tab-group-strip-id="${terminal.groupId}"]`)
  const tab = (id: string) => page.locator(`[data-tab-id="${id}"]`)
  const item = page.getByRole('menuitem', { name: /^(关闭右侧标签|Close Tabs to the Right)$/i })
  const dialog = page.getByRole('dialog', { name: /关闭右侧标签页|Close tabs to the right/i })
  async function request(id: string) {
    await tab(id).click({ button: 'right' })
    await expect(item).toBeEnabled()
    await item.click()
    await expect(dialog).toBeVisible()
    return await dialog.innerText()
  }
  return {
    tree,
    terminal,
    strip,
    tab,
    item,
    dialog,
    request,
    async cancel() {
      await dialog.getByRole('button', { name: /^(取消|Cancel)$/ }).click()
      await expect(dialog).toBeHidden()
    }
  }
}

function draftNote(pageId: string): BrowserPageAnnotation {
  const id = 'draft'
  return {
    id,
    browserPageId: pageId,
    comment: '请保留这条批注',
    intent: 'fix',
    priority: 'important',
    createdAt: '2026-05-15T00:00:00.000Z',
    payload: {
      page: {
        sanitizedUrl: 'about:blank',
        title: 'Example',
        viewportWidth: 1280,
        viewportHeight: 720,
        scrollX: 0,
        scrollY: 0,
        devicePixelRatio: 1,
        capturedAt: '2026-05-15T00:00:00.000Z'
      },
      target: {
        tagName: 'button',
        selector: 'button',
        textSnippet: 'Submit',
        htmlSnippet: '<button>Submit</button>',
        attributes: {},
        accessibility: {
          role: 'button',
          accessibleName: 'Submit',
          ariaLabel: null,
          ariaLabelledBy: null
        },
        rectViewport: { x: 0, y: 0, width: 100, height: 40 },
        rectPage: { x: 0, y: 0, width: 100, height: 40 },
        computedStyles: {
          display: 'inline-flex',
          position: 'static',
          width: '100px',
          height: '40px',
          margin: '0px',
          padding: '0px',
          color: 'rgb(0, 0, 0)',
          backgroundColor: 'rgba(0, 0, 0, 0)',
          border: '0px none',
          borderRadius: '0px',
          fontFamily: 'Geist',
          fontSize: '14px',
          fontWeight: '400',
          lineHeight: '20px',
          textAlign: 'center',
          zIndex: 'auto'
        }
      },
      nearbyText: [],
      ancestorPath: [],
      screenshot: null
    }
  }
}

export async function browserGroup(page: Page, tree: string, group: string) {
  async function open(title: string, split = false) {
    const id = await page.evaluate(
      ({ tree, group, title, split }) => {
        const state = window.__store!.getState()
        const options = split
          ? { split: { sourceGroupId: group, splitDirection: 'down' as const } }
          : { targetGroupId: group }
        return state.createBrowserTab(tree, 'about:blank', { title, ...options }).id
      },
      { tree, group, title, split }
    )
    await expect(page.locator(`[data-tab-id="${id}"]`)).toBeVisible()
    return id
  }
  const anchor = await open('工作手册')
  const first = await open('附录一')
  const second = await open('附录二')
  const draft = await open('待发批注')
  const other = await open('另一个窗格', true)
  const pageId = await page.evaluate(
    (workspace) => window.__store!.getState().browserPagesByWorkspace[workspace][0].id,
    draft
  )
  const note = draftNote(pageId)
  await page.evaluate((note) => window.__store!.getState().addBrowserPageAnnotation(note), note)
  return {
    anchor,
    first,
    second,
    draft,
    other,
    async read() {
      return page.evaluate(
        ({ tree, pageId, group }) => {
          const state = window.__store!.getState()
          const tabs = state.unifiedTabsByWorktree[tree]
          const order = (id: string) =>
            state.groupsByWorktree[tree]
              .find((g) => g.id === id)!
              .tabOrder.map((key) => tabs.find((t) => t.id === key)?.entityId)
          return {
            source: order(group),
            other: state.groupsByWorktree[tree]
              .filter((g) => g.id !== group)
              .map((g) => order(g.id)),
            browsers: state.browserTabsByWorktree[tree].map((t) => t.id).sort(),
            notes: state.browserAnnotationsByPageId[pageId]?.map((note) => note.comment)
          }
        },
        { tree, pageId, group }
      )
    }
  }
}
