import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore
} from 'react'
import { WorktreeSidebarDropIndicator } from '@/components/sidebar/worktree-list/drag/WorktreeSidebarDropIndicator'
import { useSidebarHostScopeOptions } from '@/components/sidebar/worktree-list/controls/use-sidebar-host-scope-options'
import { selectActiveBotGroupRoomId } from '@/lib/bot-group-catalog'
import { useTranslate } from '@/i18n/use-translate'
import { useBotHomeWorkspaces } from '@/lib/bot-catalog'
import { useWindowOwnershipIndex } from '@/lib/workspace/ownership/window-ownership-index'
import { useKnownNoBot } from '@/lib/bot-known-no-bot'
import { useAppStore } from '@/store'
import { cn } from '@/lib/class-names'
import { indexExecutionHostsById } from '../../../../shared/execution-host/managed-orcad-execution-host'
import { filterBotSidebarEntriesByHost } from '../../../../shared/bots/bot-sidebar-host-filter'
import {
  isSharedBotHost,
  useSharedBotRequests,
  useSharedBotHosts
} from '@/runtime/hosts/shared-bot-hosts/shared-bot-host-catalog'
import { translateHostDisplayLabel } from '@/runtime/hosts/display/execution-host-label'
import { BOTS_GROUP_KEY } from '../../../../shared/sidebar-list/sections/group-keys'
import { physicalWorkspaceOf } from '../../../../shared/workspace/identity/person-workspace-key'
import type { BotWindowClaim } from '../../../../shared/window-ownership/window-claims'
import {
  folderWorkspaceKey,
  getActiveSidebarWorkspaceId
} from '../../../../shared/workspace/identity/workspace-scope'
import { botGroupMemberBots } from '../../../../shared/bots/bot-sidebar-entries'
import {
  botSidebarEntryKey,
  getHostKeyedBotSidebarEntries,
  poppedOutBotEntryKeys,
  withTeamBotCards
} from './bot-sidebar-entry-keys'
import { duplicateNameOrdinals } from '../../../../shared/bots/bot-name-disambiguation'
import { readBotHostIds, subscribeToBotChanges } from '@/lib/bot-catalog-snapshot'
import { BotSidebarDragFrame, BotSidebarEntry, type BotSidebarEntryDrag } from './BotSidebarEntry'
import { TeamBotCardRow } from '@/workbench/bots/TeamBotCardRow'
import { BotGroupRow } from './BotGroupRow'
import { SharedBotRequestRows } from './sharing/SharedBotRequestRows'
import { useBotGroupDelete } from './use-bot-group-delete'
import { findBotGroupRoom, type BotGroup } from '../../../../shared/bots/bot-group'
import { BotSidebarSectionHeader } from './BotSidebarSectionHeader'
import { getFolderWorkspaceHostIdentity } from '../../../../shared/folder-workspaces/folder-workspace-worktree'
import { useBotHomeWorkers, useBotSidebarArrangement } from './use-bot-sidebar-arrangement'

import {
  LazyBotGroupMembersDialog,
  LazyImportBotDialog,
  LazyNewBotDialog
} from './lazy-bot-dialogs'
import { useBotPreviewFacts } from './BotCollapsedPreview'
import {
  botPreviewSignal,
  summarizeBotPreview
} from '../../../../shared/bots/bot-collapsed-preview'
import { BotSidebarSearchHost } from './BotSidebarSearch'
import { useBotCollapseAll } from './use-bot-collapse-all'
import { useBotSidebarSearch } from './use-bot-sidebar-search'
import { useBotsSidebarReveal } from './bots-sidebar-reveal'
import { BotsRevealProvider } from './bots-sidebar-reveal-context'
import { SidebarBotsEmptyState } from './SidebarBotsEmptyState'
import { BotSidebarVirtualRows } from './BotSidebarVirtualRows'
import { botSidebarVirtualScrollers } from './bot-sidebar-virtual-scroll'
import { pruneBotSidebarCompactFold } from './bot-sidebar-compact-fold'
import { useBotSidebarReorder } from './use-bot-sidebar-reorder'
import { useBotSidebarSelection } from './use-bot-sidebar-selection'
import { BotWindowOfflineStrip, BotWindowUnresolvedBotRow } from './BotWindowOfflineRows'
import {
  collectUnresolvedBotWindowClaims,
  useBotWindowScopedLists,
  useBotWindowShortcutTargetsSync
} from './bot-window-scope'
import { appStoreActions } from '@/store/actions'
import {
  useBotsActiveHome,
  useBotsKeyboardCyclePublication
} from './bots-keyboard-cycle-publication'

/** Lists bots from this computer and paired servers in the sidebar. */
export function SidebarBotsSection({
  onOpenBot,
  reorderable = false,
  windowScoped = false,
  tabScoped = false,
  scopedClaims
}: {
  onOpenBot: () => void
  reorderable?: boolean
  /** True inside a popped-out bot or bot-tab window: scopes rows, search, options, and + to this window. */
  windowScoped?: boolean
  /** True inside a popped-out bot chat tab window: omits the Bots section header and ignores inherited filters. */
  tabScoped?: boolean
  /** Explicit bot claims for a bot-tab window whose primary window claim is a group claim. */
  scopedClaims?: readonly BotWindowClaim[]
}): React.JSX.Element {
  const t = useTranslate()
  const hasRequests = useSharedBotRequests(!windowScoped).length > 0 && !windowScoped
  const savedCollapsed = useAppStore((s) => s.collapsedGroups.has(BOTS_GROUP_KEY))
  // Compact mode folds every bot's chats by default, so the per-section "collapse all" has nothing
  // left to do and would only flip saved folds the compact view ignores.
  const compactMode = useAppStore((s) => s.agentsCompactMode)
  const toggleCollapsedGroup = appStoreActions.toggleCollapsedGroup
  const activeWorkspaceId = useAppStore((s) =>
    s.activeView === 'tasks' ||
    s.activeView === 'activity' ||
    selectActiveBotGroupRoomId(s) !== null
      ? null
      : getActiveSidebarWorkspaceId(s.activeWorkspaceKey, s.activeWorktreeId)
  )
  const activeBotMatchWorkspaceId =
    tabScoped && activeWorkspaceId ? physicalWorkspaceOf(activeWorkspaceId) : activeWorkspaceId
  const { windowClaims, allBots, bots, groups, primaryBotId, primaryHostId, offlineStripDown } =
    useBotWindowScopedLists(windowScoped, scopedClaims)
  const folderWorkspaces = useBotHomeWorkspaces(bots, groups)
  const activeRoomId = useAppStore(selectActiveBotGroupRoomId)
  const activeGroupId = activeRoomId ? findBotGroupRoom(groups, activeRoomId)?.group.id : null
  const deleteGroup = useBotGroupDelete()
  const [newBotOpen, setNewBotOpen] = useState(false)
  const [newMenuOpen, setNewMenuOpen] = useState(false)
  const openNewBot = (): void => {
    setNewMenuOpen(false)
    setNewBotOpen(true)
  }
  const [importOpen, setImportOpen] = useState(false)
  const [editingGroup, setEditingGroup] = useState<BotGroup | 'new' | null>(null)
  const [pendingRenameKey, setPendingRenameKey] = useState<string | null>(null)
  // Bots and groups share one list and one order; the folded header shows bots only.
  const savedEntries = useMemo(
    () => getHostKeyedBotSidebarEntries(bots, groups, folderWorkspaces),
    [bots, groups, folderWorkspaces]
  )
  const directoryEntries = useMemo(
    () => (windowScoped || tabScoped ? savedEntries : withTeamBotCards(savedEntries, bots)),
    [windowScoped, tabScoped, savedEntries, bots]
  )
  const unresolvedClaims = useMemo(
    () => (windowScoped ? collectUnresolvedBotWindowClaims(windowClaims, bots, savedEntries) : []),
    [windowScoped, windowClaims, bots, savedEntries]
  )
  const visibleHostIds = useAppStore((s) => s.botsVisibleHostIds)
  const sharedBotHosts = useSharedBotHosts()
  const hostFilteredEntries = useMemo(
    () =>
      filterBotSidebarEntriesByHost(
        directoryEntries,
        tabScoped ? null : visibleHostIds,
        (hostId) => sharedBotHosts.length > 0 && isSharedBotHost(hostId)
      ),
    [directoryEntries, sharedBotHosts, tabScoped, visibleHostIds]
  )
  const { hostOptions } = useSidebarHostScopeOptions()
  const botHostIds = useSyncExternalStore(subscribeToBotChanges, readBotHostIds, readBotHostIds)
  const botHostOptions = useMemo(() => {
    const botHosts = new Set(botHostIds)
    return hostOptions.filter(
      (host) => botHosts.has(host.id) || host.aliasHostIds?.some((id) => botHosts.has(id))
    )
  }, [botHostIds, hostOptions])
  const botHostsById = useMemo(() => indexExecutionHostsById(botHostOptions), [botHostOptions])
  const showHostNames = new Set(botHostIds.map((id) => botHostsById.get(id)?.id ?? id)).size > 1
  // Compute home & worker statuses once and share across sorting and folded preview.
  const ownershipIndex = useWindowOwnershipIndex()
  const poppedOutEntryKeys = useMemo(
    () => poppedOutBotEntryKeys(savedEntries, ownershipIndex),
    [savedEntries, ownershipIndex]
  )
  const savedHomeBots = useMemo(
    () =>
      savedEntries.map((entry) => ({
        home: entry.home,
        bot: entry.kind === 'bot' && !poppedOutEntryKeys.has(entry.id) ? entry.bot : null
      })),
    [savedEntries, poppedOutEntryKeys]
  )
  const savedHomeWorkers = useBotHomeWorkers(savedHomeBots)
  const homeWorkersByHostIdentity = useMemo(
    () =>
      new Map(
        savedEntries.map((entry, index) => [
          getFolderWorkspaceHostIdentity(entry.home),
          savedHomeWorkers[index]!
        ])
      ),
    [savedEntries, savedHomeWorkers]
  )
  const savedRows = useMemo(
    () => savedEntries.flatMap((entry) => (entry.kind === 'bot' ? [entry] : [])),
    [savedEntries]
  )
  const savedFacts = useBotPreviewFacts(savedRows, homeWorkersByHostIdentity)
  const sortSignals = useMemo(
    () => new Map(savedFacts.map((fact) => [botSidebarEntryKey(fact.bot), fact.sortSignal])),
    [savedFacts]
  )
  // Hide sleeping bots keeps the open bot and any popped-out bot (it is open in another window, §4.1).
  const asleepIds = useMemo(
    () =>
      new Set(
        savedFacts
          .filter(
            (fact) =>
              botPreviewSignal(fact) === null &&
              !poppedOutEntryKeys.has(botSidebarEntryKey(fact.bot)) &&
              activeBotMatchWorkspaceId !== folderWorkspaceKey(fact.home.id) &&
              !homeWorkersByHostIdentity
                .get(getFolderWorkspaceHostIdentity(fact.home))
                ?.workers.some((worker) => worker.id === activeWorkspaceId)
          )
          .map((fact) => botSidebarEntryKey(fact.bot))
      ),
    [
      savedFacts,
      poppedOutEntryKeys,
      activeWorkspaceId,
      activeBotMatchWorkspaceId,
      homeWorkersByHostIdentity
    ]
  )
  const visibleEntries = useBotSidebarArrangement(
    directoryEntries,
    savedHomeWorkers,
    asleepIds,
    sortSignals,
    poppedOutEntryKeys,
    { ignoreFilters: tabScoped }
  )
  // Workspace actions apply only to rows with an accessible Home.
  const entries = useMemo(
    () => visibleEntries.filter((entry) => entry.home !== null),
    [visibleEntries]
  )
  const selectionForEntry = useBotSidebarSelection({
    entries,
    activeWorkspaceId: activeBotMatchWorkspaceId,
    activeGroupId
  })
  // Keep compact mode's per-bot expands only for bots still listed.
  useEffect(() => {
    pruneBotSidebarCompactFold(new Set(entries.map((entry) => entry.id)))
  }, [entries])
  const listRef = useRef<HTMLDivElement>(null)
  const hasEntries = hostFilteredEntries.length > 0
  const showSectionBar = !tabScoped
  const showSearch = tabScoped ? false : windowScoped ? hostFilteredEntries.length >= 2 : hasEntries
  // Search shows the list in place and nothing drags while it is open. Its toggle lives only in the
  // unfolded header, so a search always starts unfolded.
  const search = useBotSidebarSearch({
    listRef,
    savedEntries,
    searchEntries: hostFilteredEntries,
    onOpenBot,
    enabled: showSearch
  })
  const { open: searchOpen, endForReveal } = search
  // Only the saved order can be dragged, as for workspaces.
  const draggable =
    useAppStore((s) => s.botSidebarView.sortBy === 'manual') && !searchOpen && !visibleHostIds
  // The first-bot card (whose Skip turns bots off) waits until every host has answered this session
  // with no bot: a list loading or kept from before, a failed read or a homeless bot never offers it.
  const knownNoBot = useKnownNoBot(!windowScoped && directoryEntries.length === 0)
  const rows = useMemo(
    () => visibleEntries.flatMap((entry) => (entry.kind === 'bot' ? [entry] : [])),
    [visibleEntries]
  )
  // A row whose name another listed bot shares shows its place among them, so lookalikes read apart.
  const nameOrdinals = useMemo(
    () =>
      duplicateNameOrdinals(
        rows.map((entry) => ({
          key: entry.id,
          name: entry.bot.name,
          createdAt: entry.bot.createdAt
        }))
      ),
    [rows]
  )
  // Folds even while empty, so the onboarding card can be put away. A fold landing mid-search
  // (another writer) still leaves the results showing until the search ends.
  const collapsed = showSectionBar ? savedCollapsed && !searchOpen : false
  const onShortcutWorkersChange = useBotWindowShortcutTargetsSync(windowScoped, entries, collapsed)
  // The + menu unmounts with the folded header's controls; a fold it didn't see must not reopen it on unfold.
  if (collapsed && newMenuOpen) {
    setNewMenuOpen(false)
  }
  const collapseAll = useBotCollapseAll(entries, savedEntries)
  const facts = useMemo(() => {
    const factById = new Map(savedFacts.map((fact) => [botSidebarEntryKey(fact.bot), fact]))
    return entries.flatMap((entry) => factById.get(entry.id) ?? [])
  }, [savedFacts, entries])
  const preview = { ...summarizeBotPreview(facts), total: rows.length }
  // Bots reorder through the project-group header drag: one root bucket, each bot's order saved on its host.
  const drag = useBotSidebarReorder(entries, listRef)
  const listShown = !collapsed && visibleEntries.length > 0
  const singleBotExpanded =
    windowScoped && savedEntries.length === 1 && unresolvedClaims.length === 0
  const reveal = useBotsSidebarReveal(listRef, listShown, savedEntries, search.endForReveal)
  // Previous/Next workspace reaches the bot rows on screen, and a held key previews them as in Projects.
  useBotsKeyboardCyclePublication({ entries, listRef, listShown, onOpenBot })
  const { keyboardPreview, isActiveHome } = useBotsActiveHome(activeBotMatchWorkspaceId, entries)
  const handleRenameEntry = useCallback(
    (entryKey: string) => {
      endForReveal()
      setPendingRenameKey(entryKey)
      if (useAppStore.getState().collapsedGroups.has(BOTS_GROUP_KEY)) {
        toggleCollapsedGroup(BOTS_GROUP_KEY)
      }
    },
    [endForReveal, toggleCollapsedGroup]
  )
  if (pendingRenameKey !== null && !entries.some((entry) => entry.id === pendingRenameKey)) {
    setPendingRenameKey(null)
  }
  useLayoutEffect(() => {
    if (pendingRenameKey && !collapsed && listRef.current) {
      botSidebarVirtualScrollers.get(listRef.current)?.(pendingRenameKey)
    }
  }, [pendingRenameKey, collapsed])
  const toggleBots = (): void => {
    if (!search.endForFold()) {
      toggleCollapsedGroup(BOTS_GROUP_KEY)
    }
  }
  const collapseLabel = collapsed
    ? t('bots.section.expand', 'Expand Bots')
    : t('bots.section.collapse', 'Collapse Bots')

  return (
    // The sidebar's SidebarBotsSplit owns this section's height cap.
    // While searching it fills the held split, so the search area can center an empty result.
    <div
      data-bot-window-sidebar={windowScoped ? '' : undefined}
      data-bot-window-bot-id={primaryBotId}
      data-bot-window-host-id={windowScoped ? primaryHostId : undefined}
      className={cn(
        'flex min-h-0 flex-col',
        windowScoped && 'flex-1',
        !showSectionBar && 'pt-1',
        searchOpen && 'grow'
      )}
    >
      {/* Each folded face is a button of its own above the shared fold button. */}
      {showSectionBar ? (
        <BotSidebarSectionHeader
          windowScoped={windowScoped}
          reorderable={reorderable}
          collapsed={collapsed}
          collapseLabel={collapseLabel}
          preview={preview}
          toggleBots={toggleBots}
          collapseAll={compactMode ? null : collapseAll}
          searchOpen={searchOpen}
          facts={facts}
          onOpenBot={onOpenBot}
          onRenameBot={handleRenameEntry}
          hasEntries={directoryEntries.length > 0 || Boolean(visibleHostIds)}
          savedEntries={directoryEntries}
          searchButtonRef={search.buttonRef}
          onToggleSearch={search.toggleOpen}
          showSearch={showSearch}
          newMenuOpen={newMenuOpen}
          onNewMenuOpenChange={setNewMenuOpen}
          canCreateGroup={bots.length >= 2}
          onNewBot={openNewBot}
          onImport={() => setImportOpen(true)}
          onNewGroup={() => setEditingGroup('new')}
        />
      ) : null}
      {!collapsed && offlineStripDown ? <BotWindowOfflineStrip down={offlineStripDown} /> : null}
      <BotSidebarSearchHost
        search={search}
        fillHeight={windowScoped}
        panel={{
          entries: visibleEntries,
          allEntries: hostFilteredEntries,
          bots,
          onRenameEntry: handleRenameEntry,
          onManageGroupMembers: setEditingGroup
        }}
      >
        <BotsRevealProvider value={reveal}>
          <div
            ref={listRef}
            data-bot-sidebar-list=""
            data-bot-window-chat-list={windowScoped ? '' : undefined}
            className={cn(
              'bot-sidebar-scrollbar relative flex min-h-0 flex-col overflow-y-auto overscroll-y-contain [overflow-anchor:none]',
              windowScoped && 'flex-1',
              (visibleEntries.length > 0 || hasRequests || unresolvedClaims.length > 0) &&
                'pb-1 px-1',
              collapsed && 'hidden'
            )}
          >
            {/* Shares offered to this account sit first, where each agent will join the list. */}
            {collapsed || windowScoped ? null : <SharedBotRequestRows />}
            {/* A room kept after its last bot went still lists, so it can be opened or deleted. */}
            {!windowScoped && visibleHostIds && hostFilteredEntries.length === 0 && !collapsed ? (
              <div className="px-4 text-xs text-muted-foreground">
                {t('bots.options.noBotsOnSelectedHosts', 'No bots on the selected hosts.')}
              </div>
            ) : directoryEntries.length > 0 && visibleEntries.length === 0 ? (
              collapsed ? null : (
                <div className="px-4 text-xs text-muted-foreground">
                  {t('bots.options.noneMatch', 'No bots match these filters.')}
                </div>
              )
            ) : visibleEntries.length === 0 && unresolvedClaims.length === 0 ? (
              collapsed || hasRequests || windowScoped || !knownNoBot ? null : (
                <SidebarBotsEmptyState onNewBot={openNewBot} />
              )
            ) : collapsed ? null : (
              <>
                {visibleEntries.length > 0 ? (
                  <BotSidebarVirtualRows
                    entries={visibleEntries}
                    draggingId={drag.state.draggingGroupId}
                    revealId={pendingRenameKey ?? reveal.request?.target.entryKey}
                    previewId={keyboardPreview?.botEntryKey}
                    renderEntry={(entry, index) => {
                      if (entry.home === null) {
                        return (
                          <TeamBotCardRow
                            entry={entry}
                            nameOrdinal={nameOrdinals.get(entry.id) ?? null}
                          />
                        )
                      }
                      const entryDrag: BotSidebarEntryDrag | undefined = draggable
                        ? {
                            index,
                            dragging: drag.state.draggingGroupId === entry.id,
                            settling: drag.state.draggingGroupId !== null,
                            offset: drag.state.previewOffsetsById?.get(entry.id) ?? 0,
                            onPointerDown: (event) => drag.onHandlePointerDown(event, entry.id)
                          }
                        : undefined
                      const entrySelection = selectionForEntry(entry)
                      const rename = {
                        beginRename: pendingRenameKey === entry.id,
                        onBeginRenameConsumed: () =>
                          setPendingRenameKey((c) => (c === entry.id ? null : c))
                      }
                      const owner = entry.kind === 'group' ? entry.group : entry.bot
                      const host = botHostsById.get(owner.hostId)
                      const visibleHostLabel = showHostNames
                        ? host
                          ? translateHostDisplayLabel(host, t)
                          : owner.hostId
                        : undefined
                      return entry.kind === 'group' ? (
                        <BotSidebarDragFrame id={entry.id} drag={entryDrag}>
                          <BotGroupRow
                            group={entry.group}
                            home={entry.home}
                            members={botGroupMemberBots(entry.group, tabScoped ? allBots : bots)}
                            isActive={!keyboardPreview && activeGroupId === entry.group.id}
                            onOpen={onOpenBot}
                            onManageMembers={() => setEditingGroup(entry.group)}
                            onDelete={() => void deleteGroup(entry.group)}
                            dragHandle={draggable}
                            visibleHostLabel={visibleHostLabel}
                            {...rename}
                            selection={entrySelection}
                          />
                        </BotSidebarDragFrame>
                      ) : (
                        <BotSidebarEntry
                          bot={entry.bot}
                          home={entry.home}
                          isActive={isActiveHome(entry.bot, entry.home.id)}
                          onOpen={onOpenBot}
                          visibleHostLabel={visibleHostLabel}
                          nameOrdinal={nameOrdinals.get(entry.id) ?? null}
                          drag={entryDrag}
                          alwaysExpanded={singleBotExpanded}
                          ignoreSleepingWorkers={tabScoped}
                          onShortcutWorkersChange={onShortcutWorkersChange}
                          {...rename}
                          selection={entrySelection}
                        />
                      )
                    }}
                  />
                ) : null}
                {unresolvedClaims.map(({ claim, bot }) => (
                  <BotWindowUnresolvedBotRow
                    key={`${claim.hostId}|${claim.botId}`}
                    claim={claim}
                    bot={bot}
                  />
                ))}
                {drag.state.draggingGroupId !== null && drag.state.dropIndicatorY !== null ? (
                  <WorktreeSidebarDropIndicator y={drag.state.dropIndicatorY} />
                ) : null}
              </>
            )}
          </div>
        </BotsRevealProvider>
      </BotSidebarSearchHost>
      {newBotOpen ? (
        <LazyNewBotDialog
          open={newBotOpen}
          onOpenChange={setNewBotOpen}
          onCreated={onOpenBot}
          onImport={() => setImportOpen(true)}
        />
      ) : null}
      {importOpen ? (
        <LazyImportBotDialog open={importOpen} onOpenChange={setImportOpen} onCreated={onOpenBot} />
      ) : null}
      {editingGroup ? (
        <LazyBotGroupMembersDialog
          group={editingGroup === 'new' ? undefined : editingGroup}
          availableBots={windowScoped ? bots : undefined}
          onClose={() => setEditingGroup(null)}
        />
      ) : null}
    </div>
  )
}
