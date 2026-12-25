import { PanelRightClose } from 'lucide-react'
import { ContextMenuItem } from '@/components/ui/context-menu'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import { hasUnsentBrowserNotes } from '@/store/slices/browser/annotations/browser-page-annotation'
import { displayedTabOrder } from '../../bots/bot-home-tab-order'
import { isBotChatTab } from '../../bots/bot-workspace'
import { directionalCloseIds } from '../../tab-group/workspace-model/directional-close-ids'

export function CloseTabsToRightMenuItem({
  worktreeId,
  groupId,
  unifiedTabId,
  hasTabsToRight,
  onCloseToRight
}: {
  worktreeId: string
  groupId: string
  unifiedTabId: string
  hasTabsToRight: boolean
  onCloseToRight: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const canCloseToRight = useAppStore((state) => {
    if (!hasTabsToRight) {
      return false
    }
    const group = state.groupsByWorktree[worktreeId]?.find((entry) => entry.id === groupId)
    if (!group) {
      return false
    }
    const groupTabs = (state.unifiedTabsByWorktree[worktreeId] ?? []).filter(
      (tab) => tab.groupId === groupId
    )
    const candidates = groupTabs.filter(
      (tab) =>
        !isBotChatTab(tab, state) &&
        (tab.contentType !== 'browser' || !hasUnsentBrowserNotes(state, tab.entityId))
    )
    return (
      directionalCloseIds(
        displayedTabOrder(group.tabOrder, groupTabs, worktreeId),
        candidates,
        unifiedTabId,
        'right'
      ).length > 0
    )
  })
  return (
    <ContextMenuItem onSelect={onCloseToRight} disabled={!canCloseToRight}>
      <PanelRightClose className="size-3.5" />
      {t('components.tab.bar.closeTabsToRight', 'Close Tabs to the Right')}
    </ContextMenuItem>
  )
}
