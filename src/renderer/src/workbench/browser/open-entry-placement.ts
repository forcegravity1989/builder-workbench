import { useAppStore } from '@/store'
import { openFileInBrowserTab } from '@/lib/browser/documents/file-preview'
import type { WorkspaceFilePreviewPlan } from '@/lib/browser/documents/file-preview'
import { resolveLinkOpenSidePlacement } from '@/lib/links/placement/adjacent-link-open-group'
import type { AppState } from '@/store/types'
import type { TabSplitTarget } from '@/store/slices/tabs/tabs-slice-contract'
import {
  resolveBrowserLinkPlacement,
  type BrowserLinkOpeningSettings
} from '../../../../shared/browser/navigation/browser-link-opening-settings'
import { isWorkbenchShell } from '../is-workbench-shell'

/**
 * Workbench-owned薄封装：把「链接 / 本地 HTML 预览」的落点选择集中到一处，
 * 并统一以 Orca 上游 `openLinksInAppPlacement`（`'tab' | 'split'`）为单一语义源。
 */

/** 传给 createBrowserTab / openFileInBrowserTab 的「侧边落点」。 */
export type SideEntryPlacement = { targetGroupId: string } | { split: TabSplitTarget }

type LinkPlacementSettingsInput =
  | Pick<BrowserLinkOpeningSettings, 'openLinksInAppPlacement' | 'openLinksAndPreviewsInSideTab'>
  | null
  | undefined

/** 读取是否采用分屏展示；Workbench 缺省为当前窗格（`'tab'`），兼容存量 `openLinksAndPreviewsInSideTab`。 */
export function openLinksAndPreviewsInSideTabEnabled(
  settings: LinkPlacementSettingsInput
): boolean {
  return resolveBrowserLinkPlacement(settings, 'tab') === 'split'
}

/** 聊天默认占用源分组；只改变落点，不限制 HTML、系统应用或跨宿主路由。 */
export function nativeChatFileEntryPlacement(settings: LinkPlacementSettingsInput): {
  preferOpenInSourceGroup: boolean
} {
  return { preferOpenInSourceGroup: !openLinksAndPreviewsInSideTabEnabled(settings) }
}

/** 终端文件链接与 Bot 收件箱文件落点：Workbench 缺省当前窗格，原版 Orca 缺省分屏。 */
export function fileLinkEntryPlacement(settings: LinkPlacementSettingsInput): {
  preferOpenInSourceGroup: boolean
} {
  return {
    preferOpenInSourceGroup:
      resolveBrowserLinkPlacement(settings, isWorkbenchShell() ? 'tab' : 'split') === 'tab'
  }
}

/** Combined Diff 预览落点：Workbench 缺省当前窗格，原版 Orca 缺省分屏。 */
export function previewOpensInSideTab(settings: LinkPlacementSettingsInput): boolean {
  return resolveBrowserLinkPlacement(settings, isWorkbenchShell() ? 'tab' : 'split') === 'split'
}

/**
 * 为没有显式来源页签的入口（文件树右键、状态栏 Quick Links、验收报告）解析右/相邻落点：
 * 以工作树的当前活动分组作为来源分组。开关关闭时返回 null，调用方沿用原行为。
 */
export function resolveEntrySidePlacement(
  state: AppState,
  worktreeId: string,
  sourceGroupId?: string | null
): SideEntryPlacement | null {
  if (!openLinksAndPreviewsInSideTabEnabled(state.settings)) {
    return null
  }
  const groups = state.groupsByWorktree?.[worktreeId] ?? []
  if (groups.length === 0) {
    return null
  }
  const groupId = sourceGroupId ?? state.activeGroupIdByWorktree?.[worktreeId] ?? groups[0]?.id
  const placement = resolveLinkOpenSidePlacement({
    layout: state.layoutByWorktree?.[worktreeId],
    groups,
    sourceGroupId: groupId ?? undefined
  })
  if (!placement) {
    return null
  }
  return 'split' in placement ? { split: placement.split } : { targetGroupId: placement.groupId }
}

/**
 * 打开工作区文件预览（本地=内置浏览器页签，远端=文档预览），开关打开时落到侧边新页签。
 * 开关关闭时与原 `openFileInBrowserTab({ filePath, worktreeId })` 完全一致。
 */
export function openWorkspaceFilePreviewEntry(params: {
  filePath: string
  worktreeId: string
  sourceGroupId?: string | null
}): WorkspaceFilePreviewPlan {
  const state = useAppStore.getState()
  const placement = resolveEntrySidePlacement(state, params.worktreeId, params.sourceGroupId)
  const target = { filePath: params.filePath, worktreeId: params.worktreeId }
  return openFileInBrowserTab(placement ? { ...target, ...placement } : target)
}

/**
 * 为 http(s) 链接打开内置浏览器页签，开关打开时落到侧边新页签。
 * 返回 true 表示已按侧边落点打开；false 表示开关关闭或无法确定落点，调用方走原逻辑。
 */
export function openHttpLinkEntrySideTab(params: {
  worktreeId: string
  url: string
  sourceGroupId?: string | null
}): boolean {
  const state = useAppStore.getState()
  const placement = resolveEntrySidePlacement(state, params.worktreeId, params.sourceGroupId)
  if (!placement) {
    return false
  }
  state.createBrowserTab(params.worktreeId, params.url, placement)
  return true
}
