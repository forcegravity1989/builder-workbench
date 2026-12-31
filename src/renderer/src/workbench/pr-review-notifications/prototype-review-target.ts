import { runtimeDisplayName } from '../../../../shared/execution-host/runtime-display-name'
import { openFileInBrowserTab } from '@/lib/browser/documents/file-preview'
import { runtimeEnvironmentIdOrLocalUnlessTwin as getRuntimeEnvironmentIdForWorktree } from '@/lib/workspace/ownership/worktree-runtime-owner'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { basename } from '@/lib/path'
import { useAppStore } from '@/store'
import { refreshWebRuntimeSessionTabsSnapshot } from '@/runtime/web-session-tabs-sync/inventory/web-runtime-session-snapshot'
import { isWebRuntimeSessionActive } from '@/runtime/web-session-tabs-sync/identity/web-runtime-session-environment'
import { selectWebRuntimeSessionBrowserWorktree } from '@/runtime/web-session-tabs-sync/workspace-selection/web-runtime-session-workspace-selection'
import type { PrototypeReviewPageRef } from '../../../../shared/workbench/prototype-review-request'

/** The name this client knows the worktree's host by: the saved connection name, never the raw host id. */
export function hostNameForWorktree(
  state: ReturnType<typeof useAppStore.getState>,
  worktreeId: string
): string {
  const environmentId = getRuntimeEnvironmentIdForWorktree(state, worktreeId)
  if (!environmentId) {
    return '当前主机'
  }
  return (
    runtimeDisplayName(
      state.runtimeEnvironments.find((item) => item.id === environmentId)
    )?.trim() || '主机'
  )
}

/** The review reference for an HTML document in a worktree, as seen from this client. */
export function prototypeReviewPageFor(
  worktreeId: string,
  filePath: string
): PrototypeReviewPageRef {
  const state = useAppStore.getState()
  return {
    sourceEnvironmentId: getRuntimeEnvironmentIdForWorktree(state, worktreeId) ?? 'local',
    sourceHostName: hostNameForWorktree(state, worktreeId),
    worktreeId,
    documentKey: filePath,
    title: basename(filePath) || filePath
  }
}

async function resolveEnvironmentId(page: PrototypeReviewPageRef): Promise<string> {
  if (!page.sourceRuntimeId) {
    return page.sourceEnvironmentId
  }
  // Why: a note reaching the document's own host names that host by the sender's environment id,
  // which means nothing here; the stable runtime id says it is this machine.
  const local = await callRuntimeRpc<{ runtimeId?: string }>({ kind: 'local' }, 'status.get')
  if (local.runtimeId === page.sourceRuntimeId) {
    return 'local'
  }
  const snapshots = await window.api.runtimeEnvironments.getStatusSnapshots()
  const match = snapshots.find((item) => item.status?.runtimeId === page.sourceRuntimeId)
  return match?.environmentId ?? page.sourceEnvironmentId
}

/** Opens the reviewed document in this client's own preview tab. */
export async function openPrototypeReviewPage(page: PrototypeReviewPageRef): Promise<void> {
  const environmentId = await resolveEnvironmentId(page)
  if (environmentId === 'local') {
    useAppStore.getState().setActiveWorktree(page.worktreeId)
  } else {
    if (!isWebRuntimeSessionActive(environmentId)) {
      throw new Error(`${page.sourceHostName} 当前不可用`)
    }
    await refreshWebRuntimeSessionTabsSnapshot(environmentId, page.worktreeId, {
      acceptCurrentSnapshot: true,
      afterCurrentInFlight: true,
      errorMode: 'throw'
    })
    selectWebRuntimeSessionBrowserWorktree(page.worktreeId, environmentId)
  }
  const plan = openFileInBrowserTab({ filePath: page.documentKey, worktreeId: page.worktreeId })
  if (plan.status === 'unsupported') {
    throw new Error(plan.message)
  }
}
