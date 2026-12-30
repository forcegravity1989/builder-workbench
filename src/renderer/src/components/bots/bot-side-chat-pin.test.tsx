// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest'
import { useAppStore } from '@/store'
import { publishBots } from '@/lib/bot-catalog-snapshot'
import { installBotHomeTabPlacement } from './bot-home-tab-placement'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import type { Bot } from '../../../../shared/bot-types'
import type { Tab } from '../../../../shared/workspace-layout/tab-groups/tab-types'
import { createGlobalSettingsFixture } from '../../../../shared/settings/global-settings-test-fixture'

const BOT_FOLDER_ID = 'bot-pin-test-folder'
const WORKSPACE_ID = folderWorkspaceKey(BOT_FOLDER_ID)
const GROUP_ID = `group:${WORKSPACE_ID}`
const HOME_SESSION = 'sess-home-1'
const SIDE_A_SESSION = 'sess-side-a'
const SIDE_B_SESSION = 'sess-side-b'

function makeBot(): Bot {
  return {
    id: 'bot-pin-test',
    name: 'Pin Test Bot',
    hostId: LOCAL_EXECUTION_HOST_ID,
    folder: 'bot-pin-test',
    folderWorkspaceId: BOT_FOLDER_ID,
    agent: 'codex',
    avatar: null,
    paused: false,
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    members: [],
    slack: null,
    linear: null,
    github: null,
    chatSessionId: HOME_SESSION,
    createdAt: 1,
    updatedAt: 1
  }
}

function makeChatTab(id: string, entityId: string, sortOrder: number, isPinned = false): Tab {
  return {
    id,
    entityId,
    groupId: GROUP_ID,
    worktreeId: WORKSPACE_ID,
    contentType: 'agent-session',
    label: entityId,
    customLabel: null,
    color: null,
    sortOrder,
    createdAt: sortOrder + 1,
    isPinned,
    executionHostId: LOCAL_EXECUTION_HOST_ID,
    agentSessionAgent: 'codex'
  }
}

describe('Bot side chat pinning in renderer store & placement', () => {
  beforeEach(() => {
    publishBots([makeBot()])
    const homeTab = makeChatTab('tab-home', HOME_SESSION, 0, true)
    const sideA = makeChatTab('tab-side-a', SIDE_A_SESSION, 1, false)
    const sideB = makeChatTab('tab-side-b', SIDE_B_SESSION, 2, false)
    useAppStore.setState((state) => ({
      ...state,
      workspaceSessionReady: true,
      settings: createGlobalSettingsFixture({ botsEnabled: true }),
      unifiedTabsByWorktree: {
        ...state.unifiedTabsByWorktree,
        [WORKSPACE_ID]: [homeTab, sideA, sideB]
      },
      groupsByWorktree: {
        ...state.groupsByWorktree,
        [WORKSPACE_ID]: [
          {
            id: GROUP_ID,
            worktreeId: WORKSPACE_ID,
            activeTabId: 'tab-side-a',
            tabOrder: ['tab-home', 'tab-side-a', 'tab-side-b']
          }
        ]
      },
      activeGroupIdByWorktree: {
        ...state.activeGroupIdByWorktree,
        [WORKSPACE_ID]: GROUP_ID
      }
    }))
  })

  it('pins and unpins a Bot side chat while keeping Home pinned first across placement reconciliation', () => {
    const stop = installBotHomeTabPlacement(useAppStore)
    try {
      // Pin side B (which starts after side A)
      useAppStore.getState().pinTab('tab-side-b', { layoutOwnerHandled: true })

      const afterPinTabs = useAppStore.getState().unifiedTabsByWorktree[WORKSPACE_ID] ?? []
      const afterPinOrder = useAppStore.getState().groupsByWorktree[WORKSPACE_ID]?.[0]?.tabOrder

      expect(afterPinTabs.find((t) => t.id === 'tab-home')?.isPinned).toBe(true)
      expect(afterPinTabs.find((t) => t.id === 'tab-side-b')?.isPinned).toBe(true)
      expect(afterPinTabs.find((t) => t.id === 'tab-side-a')?.isPinned).toBe(false)
      // Home stays first; pinned side B moves right after Home and before unpinned side A
      expect(afterPinOrder).toEqual(['tab-home', 'tab-side-b', 'tab-side-a'])

      // Unpin side B
      useAppStore.getState().unpinTab('tab-side-b', { layoutOwnerHandled: true })
      const afterUnpinTabs = useAppStore.getState().unifiedTabsByWorktree[WORKSPACE_ID] ?? []
      expect(afterUnpinTabs.find((t) => t.id === 'tab-home')?.isPinned).toBe(true)
      expect(afterUnpinTabs.find((t) => t.id === 'tab-side-b')?.isPinned).toBe(false)
    } finally {
      stop()
    }
  })

  it('protects pinned Bot side chat from closeOtherTabs and closeTabsToRight while targeting unpinned ones', () => {
    useAppStore.getState().pinTab('tab-side-b', { layoutOwnerHandled: true })
    // Order is now [tab-home (pinned), tab-side-b (pinned), tab-side-a (unpinned)]
    expect(useAppStore.getState().closeTabsToRight('tab-home')).toEqual(['tab-side-a'])
    expect(useAppStore.getState().closeOtherTabs('tab-home')).toEqual(['tab-side-a'])
  })
})
