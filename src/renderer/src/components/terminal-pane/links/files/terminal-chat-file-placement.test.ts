import { beforeEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import { nativeChatFileOpenDeps } from '@/components/native-chat/links/actions/native-chat-link-target-actions'
import {
  captureEditorOpenLinkIntent,
  resolveEditorLinkOpenPlacement
} from '@/store/slices/editor/tabs/editor-open-target-group'
import { makeStructuredChatTab, makeTabGroup } from '@/store/slices/tabs/tab-group.test-fixture'
import { openDetectedFilePath } from './terminal-file-open-routing'
import { openLinkedFileInEditor } from './terminal-file-link-editor-open'
import type * as EditorOpenModule from './terminal-file-link-editor-open'
import { openTerminalHtmlFileInBrowser } from './terminal-file-link-browser-open'
import { selectBrowserLinkDestination } from '@/lib/browser/navigation/browser-link-destination'
import { statUserOpenedPath } from '@/lib/files/access/user-opened-local-path'
import { buildFileLinkActions } from './terminal-file-link-actions'
import {
  fileLinkEntryPlacement,
  previewOpensInSideTab
} from '@/workbench/browser/open-entry-placement'
import { syncBrowserLinkPlacementSettings } from '../../../../../../shared/browser/navigation/browser-link-opening-settings'

vi.mock('@/lib/files/access/user-opened-local-path', () => ({
  statUserOpenedPath: vi.fn(async () => ({ isDirectory: false, escapesWorktree: false }))
}))
vi.mock('../../host-files/terminal-host-workspace-file', () => ({
  resolveHostWorkspaceFile: async () => null,
  hostGrantedEditorFields: vi.fn(),
  CLIENT_LOCAL_FILE_TARGET: { kind: 'local' }
}))
vi.mock('../../host-files/terminal-file-path-mapping', () => ({
  getTerminalFileContext: () => ({
    target: { kind: 'local' },
    sourceHostResolved: true,
    worktreeId: 'wt-chat-links',
    worktreePath: '/repo'
  }),
  mapTerminalFilePath: (path: string) => path,
  shouldOpenTerminalFileWithSystemDefault: () => true,
  terminalLinkWslDistro: () => null
}))
vi.mock('./terminal-worktree-path-link', () => ({
  resolveKnownWorktreeRootPathLink: () => null,
  terminalFileSourceHost: () => 'local'
}))
vi.mock('@/lib/workspace/activation/worktree-activation', () => ({
  activateAndRevealWorkspace: vi.fn(),
  activateAndRevealWorktree: vi.fn()
}))
vi.mock('./terminal-file-link-editor-open', async (original) => ({
  ...(await original<typeof EditorOpenModule>()),
  openLinkedFileInEditor: vi.fn(() => ({
    fileId: 'notes',
    viewStateId: 'notes-view',
    groupId: 'source'
  }))
}))
vi.mock('./terminal-file-link-browser-open', () => ({
  openTerminalHtmlFileInBrowser: vi.fn(() => true)
}))

const WT = 'wt-chat-links'
const context = {
  worktreeId: WT,
  worktreePath: '/repo',
  runtimeEnvironmentId: null,
  sourceTabId: 'chat'
}

beforeEach(() => {
  vi.clearAllMocks()
  useAppStore.setState(useAppStore.getInitialState(), true)
  useAppStore.setState({
    unifiedTabsByWorktree: {
      [WT]: [
        makeStructuredChatTab({
          id: 'chat',
          entityId: 'chat',
          worktreeId: WT,
          groupId: 'source',
          executionHostId: 'local'
        })
      ]
    },
    groupsByWorktree: {
      [WT]: [
        makeTabGroup({ id: 'source', worktreeId: WT, activeTabId: 'chat', tabOrder: ['chat'] })
      ]
    },
    layoutByWorktree: { [WT]: { type: 'leaf', groupId: 'source' } }
  })
})

it.each([
  { side: false, html: false },
  { side: true, html: false },
  { side: false, html: true },
  { side: true, html: true }
])(
  'chat file routing preserves browser selection and applies side=$side for html=$html',
  async ({ side, html }) => {
    const state = useAppStore.getState()
    useAppStore.setState({ settings: { ...state.settings!, openLinksAndPreviewsInSideTab: side } })
    const filePath = `/repo/notes.${html ? 'html' : 'md'}`
    const deps = nativeChatFileOpenDeps(
      { absolutePath: filePath, line: null, column: null },
      context
    )
    openDetectedFilePath(filePath, null, null, {
      ...deps,
      ...(html ? { browserDestination: 'orca' as const } : {})
    })
    await vi.waitFor(() =>
      expect(html ? openTerminalHtmlFileInBrowser : openLinkedFileInEditor).toHaveBeenCalledOnce()
    )
    const intent = html
      ? vi.mocked(openTerminalHtmlFileInBrowser).mock.calls[0]![0].linkContext!.linkIntent!
      : vi.mocked(openLinkedFileInEditor).mock.calls[0]![1]!
    expect(intent.sourceTabId).toBe('chat')
    expect(intent.targetGroupId).toBe(side ? undefined : 'source')
    expect(
      resolveEditorLinkOpenPlacement(useAppStore.getState(), WT, intent, 'notes', 'edit')
    ).toEqual(
      side
        ? {
            kind: 'split',
            split: { sourceGroupId: 'source', splitDirection: 'right', activate: false }
          }
        : { kind: 'group', groupId: 'source' }
    )
    expect(html ? openLinkedFileInEditor : openTerminalHtmlFileInBrowser).not.toHaveBeenCalled()
  }
)

it('real browser placement pins the chat source group when the setting is off', () => {
  const destination = {
    worktreeId: WT,
    executionHostId: 'local' as const,
    browserRuntimeEnvironmentId: null,
    profileHostId: 'local' as const,
    sessionProfileId: null,
    sessionPartition: null,
    resource: { kind: 'local-file' as const, url: 'file:///repo/notes.html' }
  }
  const pinned = captureEditorOpenLinkIntent(useAppStore.getState(), WT, 'chat', {
    explicitSourceGroup: true
  })
  expect(selectBrowserLinkDestination(useAppStore.getState(), destination, pinned)).toEqual({
    status: 'ready',
    groupId: 'source',
    match: null
  })
  const automatic = captureEditorOpenLinkIntent(useAppStore.getState(), WT, 'chat')
  expect(selectBrowserLinkDestination(useAppStore.getState(), destination, automatic)).toEqual({
    status: 'ready',
    split: { sourceGroupId: 'source', splitDirection: 'right', activate: false },
    match: null
  })
})

it('a superseded default-current-group chat click never opens an old target', async () => {
  let resolveOld!: (value: { isDirectory: boolean; escapesWorktree: boolean }) => void
  vi.mocked(statUserOpenedPath).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        resolveOld = resolve
      })
  )
  const deps = nativeChatFileOpenDeps(
    { absolutePath: '/repo/old.md', line: null, column: null },
    context
  )
  openDetectedFilePath('/repo/old.md', null, null, deps)
  await vi.waitFor(() => expect(resolveOld).toBeTypeOf('function'))
  openDetectedFilePath('/repo/new.md', null, null, deps)
  await vi.waitFor(() => expect(openLinkedFileInEditor).toHaveBeenCalledOnce())
  resolveOld({ isDirectory: false, escapesWorktree: false })
  await Promise.resolve()
  expect(openLinkedFileInEditor).toHaveBeenCalledOnce()
  expect(vi.mocked(openLinkedFileInEditor).mock.calls[0]![0].filePath).toBe('/repo/new.md')
})

it('chat HTML offers the built-in Orca browser first, terminal keeps the system browser first', () => {
  const base = { worktreeId: WT, worktreePath: '/repo', runtimeEnvironmentId: null }
  const chat = buildFileLinkActions(
    '/repo/notes.html',
    null,
    null,
    {
      ...base,
      preferInAppBrowser: true
    },
    { kind: 'local' }
  )
  expect(chat.primary.external).toBe(false)
  expect(chat.alternate?.external).toBe(true)

  const terminal = buildFileLinkActions('/repo/notes.html', null, null, base, { kind: 'local' })
  expect(terminal.primary.external).toBe(true)
  expect(terminal.alternate?.external).toBe(false)
})

it('chat Markdown links stay editor opens and chat deps set the in-app preference', () => {
  const deps = nativeChatFileOpenDeps(
    { absolutePath: '/repo/notes.md', line: null, column: null },
    context
  )
  expect(deps.preferInAppBrowser).toBe(true)
  const md = buildFileLinkActions('/repo/notes.md', null, null, deps, { kind: 'local' })
  expect(md.kind).toBe('file')
  expect(md.primary.external).not.toBe(true)
  expect(md.alternate?.external).not.toBe(true)
})

it('toggling openLinksInAppPlacement updates terminal/bot file links, inline visual HTML, and diff preview placement', () => {
  const tabSettings = {
    ...useAppStore.getState().settings!,
    ...syncBrowserLinkPlacementSettings('tab')
  }
  const splitSettings = {
    ...useAppStore.getState().settings!,
    ...syncBrowserLinkPlacementSettings('split')
  }

  expect(fileLinkEntryPlacement(tabSettings)).toEqual({ preferOpenInSourceGroup: true })
  expect(fileLinkEntryPlacement(splitSettings)).toEqual({ preferOpenInSourceGroup: false })
  expect(previewOpensInSideTab(tabSettings)).toBe(false)
  expect(previewOpensInSideTab(splitSettings)).toBe(true)

  const destination = {
    worktreeId: WT,
    executionHostId: 'local' as const,
    browserRuntimeEnvironmentId: null,
    profileHostId: 'local' as const,
    sessionProfileId: null,
    sessionPartition: null,
    resource: { kind: 'local-file' as const, url: 'file:///repo/visual.html' }
  }
  const automatic = captureEditorOpenLinkIntent(useAppStore.getState(), WT, 'chat')

  useAppStore.setState({ settings: tabSettings })
  expect(selectBrowserLinkDestination(useAppStore.getState(), destination, automatic)).toEqual({
    status: 'ready',
    groupId: 'source',
    match: null
  })

  useAppStore.setState({ settings: splitSettings })
  expect(selectBrowserLinkDestination(useAppStore.getState(), destination, automatic)).toEqual({
    status: 'ready',
    split: { sourceGroupId: 'source', splitDirection: 'right', activate: false },
    match: null
  })
})
