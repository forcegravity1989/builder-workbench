import { createNonSecureContextUuid } from '../../../shared/identifiers/non-secure-context-uuid'
import type { Worktree } from '../../../shared/worktree/types'
import { isTerminalWorkspaceEmptiedOnPurpose } from '../../../shared/workspace-layout/terminal-surfaces/closed-terminal-tab-tombstones'
import { launchAgentInNewTabWithOutcome } from '@/lib/agent-session/launch/new-tab/launch-agent-in-new-tab'
import { resolveDefaultAgentForWorktree } from '@/lib/agent-session/launch/shortcuts/agent-tab-shortcuts'
import { holdEmptyWorkspaceDefaultSurfaceForLaunch } from '@/lib/workspace/activation/initial-surface/empty-workspace-default-surface-claims'
import { getWorktreeVisitTimestamp } from '@/lib/workspace/activation/worktree-visit-recency'
import { readAgentLaunchPreferencesForWorktree } from '@/runtime/agent-launch-settings/use-host-agent-launch-preferences'
import { useAppStore } from '@/store/index'
import { hasSplitLandingGroup } from '@/store/slices/tabs/split-landing-groups'
import { isWorkbenchShell } from './is-workbench-shell'

// Activation records a host-qualified visit synchronously, before session restoration.
export function mainWorkspaceSurface(tree: Worktree): true | 'first-main' | 'main-revisit' {
  if (!isWorkbenchShell() || !tree.isMainWorktree) {
    return true
  }
  const state = useAppStore.getState()
  return !getWorktreeVisitTimestamp(state.lastVisitedAtByWorktreeId, tree) &&
    !isTerminalWorkspaceEmptiedOnPurpose(state, tree.id)
    ? 'first-main'
    : 'main-revisit'
}

export async function openEmptyMainWorkspace(
  intent: 'first-main' | 'main-revisit',
  worktreeId: string,
  seedShell: () => boolean,
  initialCwd?: string
): Promise<void> {
  const host = useAppStore.getState().activeWorkspaceExecutionHostId
  const release = holdEmptyWorkspaceDefaultSurfaceForLaunch(worktreeId)
  // Detection can finish after a switch, restore, manual launch or close.
  function stillEmpty(): boolean {
    const state = useAppStore.getState()
    return (
      state.activeWorktreeId === worktreeId &&
      state.activeWorkspaceExecutionHostId === host &&
      !state.reconcileWorktreeTabModel(worktreeId).renderableTabCount &&
      !hasSplitLandingGroup(state, worktreeId) &&
      (intent === 'main-revisit' || !isTerminalWorkspaceEmptiedOnPurpose(state, worktreeId))
    )
  }
  function showChooser(): boolean {
    if (!stillEmpty()) {
      return false
    }
    const groupId = useAppStore.getState().ensureWorktreeRootGroup(worktreeId)
    useAppStore.setState((state) => ({
      splitLandingGroupIds: { ...state.splitLandingGroupIds, [groupId]: worktreeId }
    }))
    return true
  }
  try {
    // Returning to an empty main workspace should not undo a deliberate last close.
    if (intent === 'main-revisit') {
      showChooser()
      return
    }
    const agent = await resolveDefaultAgentForWorktree(useAppStore.getState, worktreeId).catch(
      () => null
    )
    if (!stillEmpty()) {
      return
    }
    const preferences = readAgentLaunchPreferencesForWorktree(useAppStore.getState(), worktreeId)
    if (preferences.defaultTuiAgent === 'blank') {
      seedShell()
      return
    }
    if (!agent) {
      showChooser()
      return
    }
    const result = launchAgentInNewTabWithOutcome({
      requestId: createNonSecureContextUuid(),
      agent,
      worktreeId,
      initialCwd,
      launchSource: 'unknown',
      pendingActivationSpawn: true,
      beforeSurfaceOpen: stillEmpty,
      onStructuredHostDeclined: () => ({ opened: showChooser() })
    })
    if (!result || 'refused' in result) {
      showChooser()
    }
  } finally {
    release()
  }
}
