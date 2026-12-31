import { useEffect, useState } from 'react'
import { DndContext } from '@dnd-kit/core'
import { defineFixture } from '../../component-fixtures/component-fixture'
import { publishBots } from '@/lib/bot-catalog-snapshot'
import { useAppStore } from '@/store'
import { installBotHomeTabPlacement } from '../bots/bot-home-tab-placement'
import type { Bot } from '../../../../shared/bot-types'
import type { Tab } from '../../../../shared/workspace-layout/tab-groups/tab-types'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import TabBar from './TabBar'

const bot: Bot = {
  id: 'release-helper',
  name: 'Release helper',
  hostId: 'local',
  folder: 'release-helper',
  folderWorkspaceId: 'fw-release-helper',
  agent: 'claude',
  avatar: null,
  paused: false,
  notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
  members: [],
  slack: null,
  linear: null,
  github: null,
  chatSessionId: 'release-helper-chat',
  createdAt: 0,
  updatedAt: 0
}
const WORKSPACE_ID = folderWorkspaceKey(bot.folderWorkspaceId)
const GROUP_ID = 'bot-home-group'
const SIDE_TITLES = [
  'Draft the release notes',
  'Triage the flaky upload test',
  'Check the nightly build',
  'Answer the docs question'
]
const noop = (): void => {}

function chatTab(
  id: string,
  entityId: string,
  label: string,
  index: number,
  color: string | null = null
): Tab & { contentType: 'agent-session' } {
  return {
    id,
    entityId,
    groupId: GROUP_ID,
    worktreeId: WORKSPACE_ID,
    executionHostId: 'local',
    contentType: 'agent-session',
    agentSessionAgent: 'claude',
    label,
    customLabel: null,
    color,
    sortOrder: index,
    createdAt: index,
    isPinned: index === 0
  }
}

function BotHomeTabsFixture({
  sideChats,
  paneHeader = false,
  homeColor = null,
  homeIndex = 0,
  homeActive = false,
  activeSideIndex = null
}: {
  sideChats: number
  /** Where the stored order holds Home, as after a restore or a new tab landed ahead of it. */
  homeIndex?: number
  homeActive?: boolean
  activeSideIndex?: number | null
  /** Mirrors TabGroupPanel's header: drag handle, quick commands and pane actions share the strip's width. */
  paneHeader?: boolean
  homeColor?: string | null
}): React.JSX.Element {
  const tabs = [
    chatTab('home-tab', bot.chatSessionId!, 'Home', 0, homeColor),
    ...Array.from({ length: sideChats }, (_, index) =>
      chatTab(
        `side-${index}`,
        `side-chat-${index}`,
        SIDE_TITLES[index % SIDE_TITLES.length],
        index + 1
      )
    )
  ]
  const order = tabs.slice(1).map((tab) => tab.id)
  order.splice(homeIndex, 0, tabs[0]!.id)
  const [activeTabId, setActiveTabId] = useState(
    homeActive ? tabs[0]!.id : (tabs[(activeSideIndex ?? sideChats - 1) + 1] ?? tabs[0]!).id
  )
  const tabBar = (
    <TabBar
      tabs={[]}
      agentSessionTabs={tabs}
      tabBarOrder={order}
      activeTabId={activeTabId}
      activeTabType="agent-session"
      worktreeId={WORKSPACE_ID}
      groupId={GROUP_ID}
      expandedPaneByTabId={{}}
      showAgentLaunchItems={false}
      onActivate={setActiveTabId}
      onActivateAgentSession={setActiveTabId}
      onClose={noop}
      onCloseOthers={noop}
      onCloseToRight={noop}
      onCloseToLeft={noop}
      onNewTerminalTab={noop}
      onNewBrowserTab={noop}
      onSetCustomTitle={noop}
      onSetTabColor={noop}
      onTogglePaneExpand={noop}
    />
  )
  return (
    // The app's shell card scopes the strip's tab dividers (main.css [data-shell-card]).
    <DndContext>
      <div data-shell-card="">
        {paneHeader ? (
          <div
            data-fixture-pane-header=""
            data-tab-group-strip-id={GROUP_ID}
            className="flex h-8 items-stretch bg-card pr-1"
          >
            <div className="@container/tab-strip group/tab-strip-row flex min-w-0 flex-1 items-stretch">
              <div className="h-full min-w-10 flex-1">{tabBar}</div>
              <div className="w-10 min-w-0 @max-[203px]/tab-strip:hidden group-has-[[data-pinned-home-with-strip]]/tab-strip-row:@max-[243px]/tab-strip:hidden" />
              <div className="flex min-w-0 items-center gap-0.5 overflow-hidden pr-0.5 pl-1.5">
                <div className="h-6 w-[47px] shrink-0 rounded-md bg-muted @max-[163px]/tab-strip:hidden group-has-[[data-pinned-home-with-strip]]/tab-strip-row:@max-[203px]/tab-strip:hidden" />
                <div className="size-7 shrink-0 rounded-md bg-muted @max-[114px]/tab-strip:hidden group-has-[[data-pinned-home-with-strip]]/tab-strip-row:@max-[154px]/tab-strip:hidden" />
              </div>
            </div>
          </div>
        ) : (
          <div data-tab-group-strip-id={GROUP_ID} className="@container/tab-strip h-8 bg-card">
            {tabBar}
          </div>
        )}
      </div>
    </DndContext>
  )
}

// The group owns focus in the store too, as after a click into it.
const STORE = {
  workspaceSessionReady: true,
  activeWorktreeId: WORKSPACE_ID,
  activeGroupIdByWorktree: { [WORKSPACE_ID]: GROUP_ID }
}

const setup = (): void => {
  publishBots([bot], { threadReplies: false, webhooks: false })
}

export const homeOnly = defineFixture({
  width: 620,
  store: STORE,
  setup,
  render: () => <BotHomeTabsFixture sideChats={0} />
})

export const homeWithSideChats = defineFixture({
  width: 900,
  store: STORE,
  setup,
  render: () => <BotHomeTabsFixture sideChats={2} />
})

// Side chats overflow the strip: they scroll while Home stays whole at the left edge.
export const homeOverflowing = defineFixture({
  width: 620,
  store: STORE,
  setup,
  render: () => <BotHomeTabsFixture sideChats={12} />
})

// A narrow split: the strip shrinks to its tab floor and scrolls, then Home narrows to its icons.
export const homeNarrowSplit = defineFixture({
  width: 160,
  store: STORE,
  setup,
  render: () => <BotHomeTabsFixture sideChats={12} />
})

// Inside a pane header whose actions share the width; resize [data-fixture-pane-header] to probe narrow splits.
export const homeInPaneHeader = defineFixture({
  width: 620,
  store: STORE,
  setup,
  render: () => <BotHomeTabsFixture sideChats={12} paneHeader />
})

// Home with a tab color: its dot must hide before it would clip in a narrow header.
export const homeColoredInPaneHeader = defineFixture({
  width: 620,
  store: STORE,
  setup,
  render: () => <BotHomeTabsFixture sideChats={12} paneHeader homeColor="#e11d48" />
})

// Past the windowing threshold: the strip mounts runs of side chats around gaps while Home stays pinned.
export const homeWindowed = defineFixture({
  width: 620,
  store: STORE,
  setup,
  render: () => <BotHomeTabsFixture sideChats={120} />
})

// Other tabs ahead of Home in the stored order (a restored layout, a newly opened tab): Home still leads.
export const homeBehindOtherTabs = defineFixture({
  width: 620,
  store: STORE,
  setup,
  render: () => <BotHomeTabsFixture sideChats={12} homeIndex={2} />
})

// Other tabs ahead of Home with Home active: Home still leads and shows as the active tab.
export const homeActiveBehindOtherTabs = defineFixture({
  width: 620,
  store: STORE,
  setup,
  render: () => <BotHomeTabsFixture sideChats={12} homeIndex={2} homeActive />
})

// The strip's first side chat is active: the divider after Home hides beside it, as between any two tabs.
export const homeBesideActiveSideChat = defineFixture({
  width: 900,
  store: STORE,
  setup,
  render: () => <BotHomeTabsFixture sideChats={3} activeSideIndex={0} />
})

const EMPTY_TABS: Tab[] = []

function parseSetTabPropsCommand(params: unknown): { tabId: string; isPinned: boolean } | null {
  if (typeof params !== 'object' || params === null || !('command' in params)) {
    return null
  }
  const { command } = params
  if (
    typeof command !== 'object' ||
    command === null ||
    !('type' in command) ||
    !('tabId' in command) ||
    !('isPinned' in command)
  ) {
    return null
  }
  const { type, tabId, isPinned } = command
  if (type === 'setTabProps' && typeof tabId === 'string' && typeof isPinned === 'boolean') {
    return { tabId, isPinned }
  }
  return null
}

function StatefulBotSideChatPinFixture(): React.JSX.Element {
  const storeTabs = useAppStore((s) => s.unifiedTabsByWorktree[WORKSPACE_ID] ?? EMPTY_TABS)
  const storeGroup = useAppStore((s) => s.groupsByWorktree[WORKSPACE_ID]?.[0])
  const agentSessionTabs = storeTabs.filter(
    (tab): tab is Tab & { contentType: 'agent-session' } => tab.contentType === 'agent-session'
  )
  const tabBarOrder = storeGroup?.tabOrder ?? agentSessionTabs.map((t) => t.id)
  const [activeTabId, setActiveTabId] = useState('side-1')

  useEffect(() => installBotHomeTabPlacement(useAppStore), [])

  useEffect(() => {
    const prevApi = window.api
    const prevCall = prevApi?.runtime?.call
    const stubCall: NonNullable<typeof prevCall> = async (req) => {
      if (req.method === 'layout.apply') {
        const parsed = parseSetTabPropsCommand(req.params)
        if (parsed) {
          if (parsed.isPinned) {
            useAppStore.getState().pinTab(parsed.tabId, { layoutOwnerHandled: true })
          } else {
            useAppStore.getState().unpinTab(parsed.tabId, { layoutOwnerHandled: true })
          }
        }
        return {
          ok: true,
          id: 'fixture-layout-apply',
          _meta: { runtimeId: 'local' },
          result: { applied: true, frameSeq: 0 }
        }
      }
      if (prevCall) {
        return prevCall(req)
      }
      return {
        ok: true,
        id: 'fixture-noop',
        _meta: { runtimeId: 'local' },
        result: {}
      }
    }
    if (prevApi?.runtime) {
      prevApi.runtime.call = stubCall
    } else {
      Reflect.set(window, 'api', { ...prevApi, runtime: { call: stubCall } })
    }
    return () => {
      if (prevApi?.runtime && prevCall) {
        prevApi.runtime.call = prevCall
      } else {
        window.api = prevApi
      }
    }
  }, [])

  return (
    <DndContext>
      <div data-shell-card="">
        <div data-tab-group-strip-id={GROUP_ID} className="@container/tab-strip h-8 bg-card">
          <TabBar
            tabs={[]}
            agentSessionTabs={agentSessionTabs}
            tabBarOrder={tabBarOrder}
            activeTabId={activeTabId}
            activeTabType="agent-session"
            worktreeId={WORKSPACE_ID}
            groupId={GROUP_ID}
            expandedPaneByTabId={{}}
            showAgentLaunchItems={false}
            onActivate={setActiveTabId}
            onActivateAgentSession={setActiveTabId}
            onClose={noop}
            onCloseOthers={noop}
            onCloseToRight={noop}
            onCloseToLeft={noop}
            onNewTerminalTab={noop}
            onNewBrowserTab={noop}
            onSetCustomTitle={noop}
            onSetTabColor={noop}
            onTogglePaneExpand={noop}
          />
        </div>
      </div>
    </DndContext>
  )
}

const STATEFUL_TABS = [
  chatTab('home-tab', bot.chatSessionId!, 'Home', 0),
  chatTab('side-0', 'side-chat-0', SIDE_TITLES[0], 1),
  chatTab('side-1', 'side-chat-1', SIDE_TITLES[1], 2),
  chatTab('side-2', 'side-chat-2', SIDE_TITLES[2], 3)
]

export const homeWithStatefulSideChatPin = defineFixture({
  width: 900,
  store: {
    ...STORE,
    unifiedTabsByWorktree: { [WORKSPACE_ID]: STATEFUL_TABS },
    groupsByWorktree: {
      [WORKSPACE_ID]: [
        {
          id: GROUP_ID,
          worktreeId: WORKSPACE_ID,
          activeTabId: 'side-1',
          tabOrder: STATEFUL_TABS.map((t) => t.id)
        }
      ]
    }
  },
  setup,
  render: () => <StatefulBotSideChatPinFixture />
})
