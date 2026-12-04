import type { AppState } from '../types'
import {
  getRepoExecutionHostId,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import type { AutomationRemovalPreviewResult } from '../../../../shared/automation-removal-preview'
import { findRepoForHost } from './repo-host-identity'
import { callRuntimeRpc } from '../../runtime/rpc/calls/runtime-rpc-call'
import { ipcOrRuntimeTargetForHostId } from '../../runtime/rpc/targets/runtime-client-target'

/** SSH targets live in the desktop catalog, so their preview is always desktop-native. */
export function loadSshTargetAutomationRemovalPreview(
  targetId: string
): Promise<AutomationRemovalPreviewResult> {
  return window.api.automations.previewRemovalCascade({ kind: 'sshTarget', targetId })
}

/**
 * Preview the automations a confirmed project removal will cascade-delete, routed to the
 * same authority the removal uses (#754). The desktop branch passes hostId; the runtime-RPC
 * branch is authority-scoped (the remote derives the host from its own owner row), so it can
 * only over-report, never miss. Mirrors removeProject's owner-row transport derivation.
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
    // Why: the owner row is missing, so the affected set cannot be derived; the removal's
    // paired-residue fallback still cascades, so surface Unknown, never an empty green list (#754, iron rule b).
    return { automations: [], error: true }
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
