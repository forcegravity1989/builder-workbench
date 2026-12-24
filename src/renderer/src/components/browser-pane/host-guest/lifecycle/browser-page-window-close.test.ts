import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store/index'
import { closeBrowserPageAfterScriptBlankNavigation } from './browser-page-window-close'

const { dispatchWorkspaceTabCommand } = vi.hoisted(() => ({
  dispatchWorkspaceTabCommand: vi.fn(() => true)
}))

vi.mock('@/lib/workspace/tabs/workspace-tab-commands', () => ({
  dispatchWorkspaceTabCommand
}))

const INITIAL_STATE = useAppStore.getState()

beforeEach(() => {
  dispatchWorkspaceTabCommand.mockClear()
})

afterEach(() => {
  useAppStore.setState(INITIAL_STATE, true)
})

function seedBrowserTab(options?: {
  docLocation?: boolean
  isPinned?: boolean
  hasAnnotations?: boolean
  extraPage?: boolean
}) {
  const closeBrowserPage = vi.fn()
  const basePage = {
    id: 'page-1',
    workspaceId: 'ws-1',
    worktreeId: 'wt-1',
    url: 'https://example.com/detail',
    title: 'Detail',
    loading: false,
    faviconUrl: null,
    canGoBack: false,
    canGoForward: false,
    loadError: null,
    createdAt: 1,
    ...(options?.docLocation
      ? {
          docLocation: {
            kind: 'workspace-doc' as const,
            worktreeId: 'wt-1',
            filePath: '/repo/doc.html',
            relativePath: 'doc.html'
          }
        }
      : {})
  }
  const pages = options?.extraPage
    ? [basePage, { ...basePage, id: 'page-2', url: 'https://example.com/other' }]
    : [basePage]

  useAppStore.setState({
    browserTabsByWorktree: {
      'wt-1': [
        {
          id: 'ws-1',
          worktreeId: 'wt-1',
          url: 'https://example.com/detail',
          title: 'Detail',
          loading: false,
          faviconUrl: null,
          canGoBack: false,
          canGoForward: false,
          loadError: null,
          activePageId: 'page-1',
          createdAt: 1
        }
      ]
    },
    browserPagesByWorkspace: {
      'ws-1': pages
    },
    unifiedTabsByWorktree: {
      'wt-1': [
        {
          id: 'tab-1',
          entityId: 'ws-1',
          groupId: 'group-1',
          worktreeId: 'wt-1',
          contentType: 'browser',
          label: 'Detail',
          customLabel: null,
          color: null,
          sortOrder: 0,
          isPinned: options?.isPinned ?? false,
          isPreview: false,
          createdAt: 1
        }
      ]
    },
    browserAnnotationsByPageId: options?.hasAnnotations
      ? {
          'page-1': [
            // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: closeBrowserPageAfterScriptBlankNavigation only checks array length.
            {
              id: 'ann-1',
              pageId: 'page-1',
              comment: 'unsent note',
              createdAt: 1
            } as never
          ]
        }
      : {},
    closeBrowserPage
  })
  return { closeBrowserPage }
}

describe('closeBrowserPageAfterScriptBlankNavigation', () => {
  it('closes the workspace browser tab for a single-page browser workspace', () => {
    seedBrowserTab()
    expect(closeBrowserPageAfterScriptBlankNavigation('page-1')).toBe(true)
    expect(dispatchWorkspaceTabCommand).toHaveBeenCalledWith({
      type: 'close',
      target: { kind: 'tab', worktreeId: 'wt-1', tabId: 'tab-1' }
    })
  })

  it('closes only the page when the browser workspace has multiple pages', () => {
    const { closeBrowserPage } = seedBrowserTab({ extraPage: true })
    expect(closeBrowserPageAfterScriptBlankNavigation('page-1')).toBe(true)
    expect(closeBrowserPage).toHaveBeenCalledWith('page-1')
    expect(dispatchWorkspaceTabCommand).not.toHaveBeenCalled()
  })

  it('refuses to close docLocation, pinned tabs, or tabs with unsent annotations', () => {
    for (const guard of [{ docLocation: true }, { isPinned: true }, { hasAnnotations: true }]) {
      const { closeBrowserPage } = seedBrowserTab(guard)
      expect(closeBrowserPageAfterScriptBlankNavigation('page-1')).toBe(false)
      expect(closeBrowserPage).not.toHaveBeenCalled()
      expect(dispatchWorkspaceTabCommand).not.toHaveBeenCalled()
    }
  })
})
