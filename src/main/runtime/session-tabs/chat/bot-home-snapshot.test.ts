import { describe, expect, it } from 'vitest'
import { botHomeChatPinRefusal, placeBotHomeInSnapshot, withBotHomePins } from './bot-home-snapshot'
import type { RuntimeMobileSessionTabsSnapshot } from '../../../../shared/remote-runtime/session-graph/runtime-session-contracts'

describe('bot-home-snapshot side chat pinning', () => {
  const HOME = 'sess-home'
  const SIDE_A = 'sess-side-a'
  const SIDE_B = 'sess-side-b'

  it('keeps Home pinned while allowing side chats to pin and unpin', () => {
    expect(botHomeChatPinRefusal(HOME, HOME, false)).toBe("A bot's Home chat stays pinned")
    expect(botHomeChatPinRefusal(HOME, HOME, true)).toBeNull()
    expect(botHomeChatPinRefusal(HOME, SIDE_A, true)).toBeNull()
    expect(botHomeChatPinRefusal(HOME, SIDE_A, false)).toBeNull()
  })

  it('preserves pinned side chats and normalizes unpinned side chats in withBotHomePins', () => {
    const result = withBotHomePins(
      {
        tabs: [
          { type: 'agent-session', id: 'tab-home', sessionId: HOME, isPinned: false },
          { type: 'agent-session', id: 'tab-side-a', sessionId: SIDE_A, isPinned: true },
          { type: 'agent-session', id: 'tab-side-b', sessionId: SIDE_B }
        ]
      },
      HOME
    )
    expect(result.tabs).toEqual([
      { type: 'agent-session', id: 'tab-home', sessionId: HOME, isPinned: true },
      { type: 'agent-session', id: 'tab-side-a', sessionId: SIDE_A, isPinned: true },
      { type: 'agent-session', id: 'tab-side-b', sessionId: SIDE_B, isPinned: false }
    ])
  })

  it('keeps Home first while preserving pinned side chat flags across placeBotHomeInSnapshot', () => {
    const snapshot: RuntimeMobileSessionTabsSnapshot = {
      worktree: 'folder:bot-1',
      publicationEpoch: 'e1',
      snapshotVersion: 1,
      activeGroupId: 'g1',
      activeTabId: 'tab-side-a',
      activeTabType: 'agent-session',
      tabGroups: [
        {
          id: 'g1',
          activeTabId: 'tab-side-a',
          tabOrder: ['tab-side-a', 'tab-home', 'tab-side-b']
        }
      ],
      tabs: [
        {
          type: 'agent-session',
          id: 'tab-side-a',
          title: 'Side A',
          sessionId: SIDE_A,
          agent: 'codex',
          isActive: true,
          isPinned: true
        },
        {
          type: 'agent-session',
          id: 'tab-home',
          title: 'Home',
          sessionId: HOME,
          agent: 'codex',
          isActive: false,
          isPinned: true
        },
        {
          type: 'agent-session',
          id: 'tab-side-b',
          title: 'Side B',
          sessionId: SIDE_B,
          agent: 'codex',
          isActive: false,
          isPinned: false
        }
      ]
    }

    const placed = placeBotHomeInSnapshot(snapshot, HOME, 'tab-home')
    expect(placed.tabGroups?.[0]?.tabOrder).toEqual(['tab-home', 'tab-side-a', 'tab-side-b'])
    expect(placed.tabs.find((t) => t.id === 'tab-home')?.isPinned).toBe(true)
    expect(placed.tabs.find((t) => t.id === 'tab-side-a')?.isPinned).toBe(true)
    expect(placed.tabs.find((t) => t.id === 'tab-side-b')?.isPinned).toBe(false)
  })
})
