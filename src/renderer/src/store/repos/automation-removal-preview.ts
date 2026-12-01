import type { AppState } from '../types'
import {
  getRepoExecutionHostId,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import type { AutomationRemovalPreviewResult } from '../../../../shared/automation-removal-preview'
import { findRepoForHost } from './repo-host-identity'
import { callRuntimeRpc } from '../../runtime/rpc/calls/runtime-rpc-call'
import { ipcOrRuntimeTargetForHostId } from '../../runtime/rpc/targets/runtime-client-target'

const EMPTY_PREVIEW: AutomationRemovalPreviewResult = { automations: [] }

/** SSH targets live in the desktop catalog, so their preview is always desktop-native. */
export function loadSshTargetAutomationRemovalPreview(
  targetId: string
): Promise<AutomationRemovalPreviewResult> {
  return window.api.automations.previewRemovalCascade({ kind: 'sshTarget', targetId })
}

/**
 * Preview the automations a confirmed project removal will cascade-delete, routed to
 * the same authority and host scope the removal itself uses (#754). Mirrors removeProject's
 * owner-row transport derivation so the dialog names exactly what that removal will delete.
 */
export async function loadRepoAutomationRemovalPreview(
  state: AppState,
  repoId: string,
  hostId: ExecutionHostId | null
): Promise<AutomationRemovalPreviewResult> {
  const ownerRepo = findRepoForHost(state.repos, repoId, {
    settings: state.settings,
    hostId: hostId ?? undefined
  })
  if (!ownerRepo) {
    return EMPTY_PREVIEW
  }
  const ownerHostId = getRepoExecutionHostId(ownerRepo)
  // Why: derive the transport from the owner row's host (as removeProject does) so an SSH-host
  // project never previews against the focused runtime; the cascade stays on this authority (#13071).
  const target = ipcOrRuntimeTargetForHostId(ownerHostId)
  if (!target) {
    // Why: an unresolved owner makes the removal throw; surface Unknown, never an empty green list (#754, iron rule b).
    return { automations: [], error: true }
  }
  if (target.kind === 'local') {
    return window.api.automations.previewRemovalCascade({
      kind: 'repo',
      repoId,
      hostId: ownerHostId
    })
  }
  return callRuntimeRpc<AutomationRemovalPreviewResult>(
    target,
    'workbench.automations.previewRemovalCascade',
    { kind: 'repo', repoId },
    { timeoutMs: 15_000, wake: true }
  )
}
