// @vitest-environment happy-dom

import type * as RuntimeRpcCallModule from '@/runtime/rpc/calls/runtime-rpc-call'
import { afterEach, expect, it, vi } from 'vitest'
import {
  drawTabsFromMain,
  type TabsDrawnFromMain
} from '@/store/slices/tabs/tabs-drawn-from-main.test-fixture'
import { useAppStore } from '@/store'
import { captureEditorOpenLinkIntent } from '@/store/slices/editor/tabs/editor-open-target-group'
import {
  makeStructuredChatTab,
  makeTabGroup,
  makeUnifiedTab
} from '@/store/slices/tabs/tab-group.test-fixture'
import type { TabGroupLayoutNode } from '../../../../../../shared/workspace-layout/tab-groups/tab-types'
import { openLinkedFileInEditor } from './terminal-file-link-editor-open'

vi.mock('@/runtime/rpc/calls/runtime-rpc-call', async (importOriginal) =>
  (
    await import('@/runtime/workspace-layout/testing/layout-apply-test-transport.test-fixture')
  ).runtimeRpcClientWithLayoutApply({
    ...(await importOriginal<typeof RuntimeRpcCallModule>()),
    callRuntimeRpc: vi.fn().mockResolvedValue({ ok: true })
  })
)
vi.mock('@/runtime/workspace-layout/frames/runtime-layout-client', async (importOriginal) =>
  (
    await import('@/runtime/workspace-layout/testing/layout-apply-test-transport.test-fixture')
  ).runtimeLayoutClientWithTestFrames(await importOriginal())
)

let drawn: TabsDrawnFromMain | undefined
afterEach(() => {
  drawn?.close()
  drawn = undefined
})
const WT = 'wt-md-preview'
const FILE = {
  filePath: '/repo/docs/notes.md',
  relativePath: 'docs/notes.md',
  worktreeId: WT,
  runtimeEnvironmentId: null
}
const state = () => useAppStore.getState()
const linkedEditorTabs = () => {
  const fileId = state().openFiles.find((file) => file.filePath === FILE.filePath)?.id
  return (state().unifiedTabsByWorktree[WT] ?? []).filter((tab) => tab.entityId === fileId)
}

function seed(groups: string[], layout: TabGroupLayoutNode, editorIn: string[] = []): void {
  useAppStore.setState(useAppStore.getInitialState(), true)
  const chat = makeStructuredChatTab({ id: 'chat', worktreeId: WT, entityId: 'chat', groupId: 'a' })
  const editors = editorIn.map((groupId) =>
    makeUnifiedTab({ id: `ed-${groupId}`, worktreeId: WT, groupId, contentType: 'editor' })
  )
  useAppStore.setState({
    openFiles: editors.map(({ entityId }) => ({
      ...FILE,
      id: entityId,
      filePath: `/repo/${entityId}.ts`,
      relativePath: `${entityId}.ts`,
      language: 'typescript',
      mode: 'edit',
      isDirty: false
    })),
    unifiedTabsByWorktree: { [WT]: [chat, ...editors] },
    groupsByWorktree: {
      [WT]: groups.map((id) =>
        makeTabGroup({
          id,
          worktreeId: WT,
          tabOrder: id === 'a' ? ['chat'] : [`ed-${id}`],
          activeTabId: id === 'a' ? 'chat' : `ed-${id}`
        })
      )
    },
    layoutByWorktree: { [WT]: layout },
    activeGroupIdByWorktree: { [WT]: 'a' }
  })
}

const open = () =>
  openLinkedFileInEditor(
    FILE,
    captureEditorOpenLinkIntent(state(), WT, 'chat'),
    { line: null, column: null },
    () => true
  )

it('with one group, opens in a new split beside the chat and leaves the chat showing', async () => {
  seed(['a'], { type: 'leaf', groupId: 'a' })
  drawn = await drawTabsFromMain(useAppStore)
  expect(open()).not.toBeNull()
  await drawn.settle()
  const opened = linkedEditorTabs()
  expect(opened).toHaveLength(1)
  const [editor] = opened
  expect(editor?.groupId).toBeDefined()
  expect(editor?.groupId).not.toBe('a')
  expect(state().groupsByWorktree[WT].find((group) => group.id === 'a')?.activeTabId).toBe('chat')
})

it('opens in the editor group next to the chat, and a second open reuses that editor', async () => {
  seed(
    ['a', 'b'],
    {
      type: 'split',
      direction: 'horizontal',
      first: { type: 'leaf', groupId: 'a' },
      second: { type: 'leaf', groupId: 'b' }
    },
    ['b']
  )
  drawn = await drawTabsFromMain(useAppStore)
  expect(open()).not.toBeNull()
  await drawn.settle()
  expect(linkedEditorTabs().map((tab) => tab.groupId)).toEqual(['b'])
  expect(open()).not.toBeNull()
  await drawn.settle()
  expect(linkedEditorTabs().map((tab) => tab.groupId)).toEqual(['b'])
  expect(state().groupsByWorktree[WT].map((group) => group.id)).toEqual(['a', 'b'])
})

it('lands beside the chat when focus changes after capturing the link intent', async () => {
  seed(
    ['a', 'b', 'c'],
    {
      type: 'split',
      direction: 'horizontal',
      first: { type: 'leaf', groupId: 'a' },
      second: {
        type: 'split',
        direction: 'vertical',
        first: { type: 'leaf', groupId: 'b' },
        second: { type: 'leaf', groupId: 'c' }
      }
    },
    ['b', 'c']
  )
  drawn = await drawTabsFromMain(useAppStore)
  const intent = captureEditorOpenLinkIntent(state(), WT, 'chat')
  state().focusGroup(WT, 'c')
  expect(state().activeGroupIdByWorktree[WT]).toBe('c')
  expect(
    openLinkedFileInEditor(FILE, intent, { line: null, column: null }, () => true)
  ).not.toBeNull()
  await drawn.settle()
  expect(linkedEditorTabs().map((tab) => tab.groupId)).toEqual(['b'])
})
