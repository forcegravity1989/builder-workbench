/**
 * Affected-set and cascade deletion for human-confirmed host/project removal.
 *
 * Removal means the user has abandoned the automations that ran on that host or
 * project, so the removal entry deletes them in the same authority's store. The
 * affected set reuses the native host attribution (the SSH reassignment pin set,
 * the run-repo identity and the list projection); deletion reuses the native
 * `deleteAutomation`, which already cascades run history and the prune gate. No
 * parallel deletion or projection is introduced here.
 */

import type { Automation } from '../../../shared/automations/automation-definition'
import type { PersistedState } from '../../../shared/orca-profiles/persisted-state-types'
import { getAutomationRunRepoId } from '../../../shared/automations/history/automation-run-identity'
import { projectAutomationSelector } from '../../../shared/automations/ownership/automation-list-scope'
import { resolveAutomationWorkspaceHost } from '../../../shared/automations/ownership/automation-workspace-pin'
import {
  LOCAL_EXECUTION_HOST_ID,
  toSshExecutionHostId,
  type ExecutionHostId
} from '../../../shared/execution-host/execution-host'
import type { AutomationProjectionContext } from '../../../shared/automations/ownership/automation-list-scope'
import {
  automationIdsPinnedToSshTarget,
  automationOwnerPrecondition,
  automationProjectionContext,
  type AutomationStorageAuthority
} from './automation-owner-projection'
import {
  deleteAutomation as deleteAutomationOperation,
  type AutomationDefinitionOperations
} from './automation-definition-operations'

function folderHostState(state: PersistedState) {
  return {
    folderWorkspaces: state.folderWorkspaces ?? [],
    projectGroups: state.projectGroups ?? [],
    repos: state.repos ?? []
  }
}

/**
 * Automations that run on a removed SSH target: those whose stored target names it,
 * plus those whose workspace pins them to it — the same union the native SSH
 * reassignment migration uses, so a pinned record is never left behind.
 */
export function automationsForRemovedSshTarget(
  state: PersistedState,
  targetId: string
): Automation[] {
  const pinned = automationIdsPinnedToSshTarget(state, targetId)
  return (state.automations ?? []).filter(
    (automation) =>
      (automation.executionTargetType === 'ssh' && automation.executionTargetId === targetId) ||
      pinned.has(automation.id)
  )
}

/**
 * The host an automation executes on. Healthy records answer through the list
 * projection; an already-orphaned record still names its host through the workspace
 * pin or its stored target, so removal can attribute it without a live registration.
 * A stored target answers even when the workspace pin is ambiguous, so the record is
 * attributed to the host it names rather than dropped. `null` only when neither a pin
 * nor a stored target names a host, leaving that record for the orphan bucket.
 */
function automationExecutionHostId(
  state: PersistedState,
  context: AutomationProjectionContext,
  automation: Automation
): ExecutionHostId | null {
  const selector = projectAutomationSelector(automation, context)
  if (selector.kind === 'ssh') {
    return toSshExecutionHostId(selector.targetId)
  }
  if (selector.kind === 'self') {
    return LOCAL_EXECUTION_HOST_ID
  }
  const workspaceHost = resolveAutomationWorkspaceHost(
    folderHostState(state),
    automation.workspaceId
  )
  if (workspaceHost.kind === 'ssh') {
    return toSshExecutionHostId(workspaceHost.targetId)
  }
  if (workspaceHost.kind === 'local') {
    return LOCAL_EXECUTION_HOST_ID
  }
  const targetId = automation.executionTargetId?.trim()
  if (automation.executionTargetType === 'ssh' && targetId) {
    return toSshExecutionHostId(targetId)
  }
  if (automation.executionTargetType === 'local') {
    return LOCAL_EXECUTION_HOST_ID
  }
  return null
}

/**
 * Automations that run on a removed project. Without a host this is every record
 * whose run repo is the removed id (a full `removeProject`); with a host it narrows
 * to that host's records, so a duplicate id on another host keeps its automations.
 */
export function automationsForRemovedRepo(
  state: PersistedState,
  storageAuthority: AutomationStorageAuthority,
  repoId: string,
  hostId?: ExecutionHostId
): Automation[] {
  const candidates = (state.automations ?? []).filter(
    (automation) => getAutomationRunRepoId(automation) === repoId
  )
  if (hostId === undefined) {
    return candidates
  }
  const context = automationProjectionContext(state, storageAuthority, false)
  return candidates.filter(
    (automation) => automationExecutionHostId(state, context, automation) === hostId
  )
}

/**
 * Delete each affected automation through the native operation, passing its current
 * owner precondition so the fence accepts the delete whether the record is healthy
 * or already orphaned. Run history and the prune gate cascade inside the operation.
 * The native operation flushes the whole state per record; a removed host with N
 * automations would otherwise do N synchronous serialize-and-rename cycles, so the
 * per-record flush is deferred and the batch is written once (#754).
 */
export function cascadeDeleteAutomations(
  operations: AutomationDefinitionOperations,
  automations: readonly Automation[]
): string[] {
  if (automations.length === 0) {
    return []
  }
  const deleted: string[] = []
  const batched: AutomationDefinitionOperations = { ...operations, flush: () => {} }
  for (const automation of automations) {
    const expectedOwner = automationOwnerPrecondition(
      operations.state,
      operations.storageAuthority,
      automation.id
    )
    deleteAutomationOperation(batched, automation.id, expectedOwner ? { expectedOwner } : undefined)
    deleted.push(automation.id)
  }
  operations.flush()
  return deleted
}
