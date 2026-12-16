import { useAppStore } from '@/store'
import { openFileInBrowserTab } from '@/lib/browser/documents/file-preview'
import type { WorkspaceFilePreviewPlan } from '@/lib/browser/documents/file-preview'
import { resolveLinkOpenSidePlacement } from '@/lib/links/placement/adjacent-link-open-group'
import type { AppState } from '@/store/types'
import type { TabSplitTarget } from '@/store/slices/tabs/tabs-slice-contract'

/**
 * Workbench-owned薄封装：把「链接 / 本地 HTML 预览」的落点选择集中到一处。
 *
 * 背景：BW #654 曾把编辑器 HTML 预览从右侧分栏改回主工作区整页页签，以修复易用性；
 * 本需求不推翻 #654，而是提供一个 **默认关闭** 的开关。开关打开后，文件树右键预览、
 * 验收本地 HTML 报告、Quick Links、编辑器小眼睛、聊天文件链接等入口统一走右/相邻分组。
 * 聊天文件链接默认固定源分组，其余入口关闭时沿用原整页落点。
 *
 * 落点复用上游已有的 `resolveLinkOpenSidePlacement`（相邻分组优先，否则向右分屏），
 * 不改通用落点规则；业务判定在 BW 文件，原生入口只保留薄接线。
 */

/** 传给 createBrowserTab / openFileInBrowserTab 的「侧边落点」。 */
export type SideEntryPlacement = { targetGroupId: string } | { split: TabSplitTarget }

/** 读取开关；缺省 false，保持上游行为不变。 */
export function openLinksAndPreviewsInSideTabEnabled(settings: AppState['settings']): boolean {
  return settings?.openLinksAndPreviewsInSideTab === true
}

/** 聊天默认占用源分组；只改变落点，不限制 HTML、系统应用或跨宿主路由。 */
export function nativeChatFileEntryPlacement(settings: AppState['settings']): {
  preferOpenInSourceGroup: boolean
} {
  return { preferOpenInSourceGroup: !openLinksAndPreviewsInSideTabEnabled(settings) }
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
