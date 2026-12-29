/**
 * 常用链接的项目级持久化（renderer 侧 RPC 包装）。
 * 数据由主进程写在 Orca 应用数据目录，按「仓库路径 + connectionId」键控：
 * 工作树清理、项目更新或换工作区都不会丢，同一项目在不同工作区共享一份。
 */
import type { QuickLink, QuickLinksLoadResult } from '../../../../shared/workbench/quick-links'

export type { QuickLinksLoadResult } from '../../../../shared/workbench/quick-links'

/** 读取当前项目的常用链接；旧版工作树文件在首次读取时由主进程迁移。 */
export async function loadQuickLinks(
  repoPath: string,
  connectionId?: string | null
): Promise<QuickLinksLoadResult> {
  return window.api.quickLinks.load({ repoPath, connectionId })
}

/** 写回当前项目的常用链接；失败时抛出可读错误，不静默丢失。 */
export async function saveQuickLinks(
  repoPath: string,
  connectionId: string | null | undefined,
  links: QuickLink[]
): Promise<void> {
  await window.api.quickLinks.save({ repoPath, connectionId, links })
}
