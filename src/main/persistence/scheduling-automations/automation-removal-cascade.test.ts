import { describe, expect, it, vi } from 'vitest'
import type { Automation } from '../../../shared/automations/automation-definition'
import type { PersistedState } from '../../../shared/orca-profiles/persisted-state-types'
import { toSshExecutionHostId } from '../../../shared/execution-host/execution-host'
import {
  automationsForRemovedRepo,
  automationsForRemovedSshTarget,
  cascadeDeleteAutomations
} from './automation-removal-cascade'
import type { AutomationDefinitionOperations } from './automation-definition-operations'

function automation(overrides: Partial<Automation> & { id: string }): Automation {
  return {
    name: overrides.id,
    prompt: 'go',
    precheck: null,
    agentId: 'claude',
    projectId: 'repo-local',
    executionTargetType: 'local',
    executionTargetId: 'local',
    schedulerOwner: 'local_host_service',
    workspaceMode: 'new_per_run',
    workspaceId: null,
    baseBranch: null,
    reuseSession: false,
    timezone: 'UTC',
    rrule: 'FREQ=DAILY',
    dtstart: 0,
    enabled: true,
    nextRunAt: 0,
    missedRunPolicy: 'run_once_within_grace',
    missedRunGraceMinutes: 720,
    createdAt: 0,
    updatedAt: 0,
    ...overrides
  } as Automation
}

function makeState(): PersistedState {
  return {
    repos: [
      { id: 'repo-local', path: '/local', displayName: 'Local', addedAt: 1 },
      {
        id: 'repo-ssh',
        path: '/remote',
        displayName: 'Remote',
        connectionId: 'ssh-live',
        addedAt: 1
      },
      {
        id: 'repo-ssh-other',
        path: '/other',
        displayName: 'Other',
        connectionId: 'ssh-other',
        addedAt: 1
      },
      { id: 'dup', path: '/dup-local', displayName: 'DupLocal', addedAt: 1 },
      { id: 'dup', path: '/dup-ssh', displayName: 'DupSsh', connectionId: 'ssh-live', addedAt: 1 }
    ],
    sshTargets: [
      { id: 'ssh-live', label: 'Live', host: 'box', port: 22, username: 'me', generation: 7 },
      { id: 'ssh-other', label: 'Other', host: 'box2', port: 22, username: 'me', generation: 3 }
    ],
    sshTargetGenerationCounter: 7,
    projectHostSetups: [],
    projectGroups: [],
    folderWorkspaces: [
      { id: 'ws-pin', folderPath: '/pin', projectGroupId: null, connectionId: 'ssh-live' }
    ],
    automations: [
      automation({
        id: 'a-ssh-live',
        projectId: 'repo-ssh',
        executionTargetType: 'ssh',
        executionTargetId: 'ssh-live',
        executionTargetGeneration: 7,
        schedulerOwner: 'ssh_bridge'
      }),
      automation({
        id: 'a-ssh-other',
        projectId: 'repo-ssh-other',
        executionTargetType: 'ssh',
        executionTargetId: 'ssh-other',
        executionTargetGeneration: 3,
        schedulerOwner: 'ssh_bridge'
      }),
      automation({ id: 'a-local', projectId: 'repo-local' }),
      // A local project whose workspace pins the run to ssh-live: the pin, not the
      // project, decides its host, so removing ssh-live must take it too.
      automation({
        id: 'a-pinned',
        projectId: 'repo-local',
        workspaceMode: 'existing',
        workspaceId: 'folder:ws-pin'
      }),
      // Already orphaned (its target is gone) but still names repo-ssh.
      automation({
        id: 'a-orphan',
        projectId: 'repo-ssh',
        executionTargetType: 'ssh',
        executionTargetId: 'ssh-gone',
        executionTargetGeneration: 1,
        schedulerOwner: 'ssh_bridge'
      }),
      automation({ id: 'a-dup-local', projectId: 'dup' }),
      automation({
        id: 'a-dup-ssh',
        projectId: 'dup',
        executionTargetType: 'ssh',
        executionTargetId: 'ssh-live',
        executionTargetGeneration: 7,
        schedulerOwner: 'ssh_bridge'
      })
    ],
    automationRuns: [
      {
        id: 'run-ssh',
        automationId: 'a-ssh-live',
        status: 'completed',
        startedAt: 1,
        finishedAt: 2
      },
      {
        id: 'run-local',
        automationId: 'a-local',
        status: 'completed',
        startedAt: 1,
        finishedAt: 2
      },
      {
        id: 'run-pinned',
        automationId: 'a-pinned',
        status: 'completed',
        startedAt: 1,
        finishedAt: 2
      }
    ]
  } as unknown as PersistedState
}

function operations(
  state: PersistedState,
  flush: () => void = () => {}
): AutomationDefinitionOperations {
  return { state, storageAuthority: 'desktop', flush, recordCreated: () => {} }
}

function ids(automations: readonly Automation[]): string[] {
  return automations.map((entry) => entry.id).sort()
}

// #754 core algorithm: which automations a removal abandons. Host attribution comes
// from the stored execution target (with a workspace-pin fallback), so the affected set
// stays stable after the registration is dropped — the property the kill-safe single
// durable write relies on.
describe('automationsForRemovedSshTarget', () => {
  it('takes direct ssh and workspace-pinned records, not other hosts or unknown targets', () => {
    expect(ids(automationsForRemovedSshTarget(makeState(), 'ssh-live'))).toEqual([
      'a-dup-ssh',
      'a-pinned',
      'a-ssh-live'
    ])
    expect(automationsForRemovedSshTarget(makeState(), 'ssh-nope')).toEqual([])
  })
})

describe('automationsForRemovedRepo', () => {
  it('takes every run-repo record including orphans, and scopes a duplicate id by host', () => {
    // Run-repo filter keeps an already-orphaned record that still names the removed repo.
    expect(ids(automationsForRemovedRepo(makeState(), 'desktop', 'repo-ssh'))).toEqual([
      'a-orphan',
      'a-ssh-live'
    ])
    // A duplicate id spans two hosts: no host takes both, a host takes only its own.
    expect(ids(automationsForRemovedRepo(makeState(), 'desktop', 'dup'))).toEqual([
      'a-dup-local',
      'a-dup-ssh'
    ])
    expect(ids(automationsForRemovedRepo(makeState(), 'desktop', 'dup', 'local'))).toEqual([
      'a-dup-local'
    ])
    expect(
      ids(
        automationsForRemovedRepo(makeState(), 'desktop', 'dup', toSshExecutionHostId('ssh-live'))
      )
    ).toEqual(['a-dup-ssh'])
  })
})

describe('cascadeDeleteAutomations', () => {
  it('deletes the affected set and its run history in one flush, through the native fence', () => {
    const state = makeState()
    const flush = vi.fn()
    const deleted = cascadeDeleteAutomations(
      operations(state, flush),
      automationsForRemovedSshTarget(state, 'ssh-live')
    )
    expect(deleted.sort()).toEqual(['a-dup-ssh', 'a-pinned', 'a-ssh-live'])
    expect(ids(state.automations ?? [])).toEqual([
      'a-dup-local',
      'a-local',
      'a-orphan',
      'a-ssh-other'
    ])
    // run-ssh and run-pinned cascaded; run-local survives.
    expect((state.automationRuns ?? []).map((run) => run.id)).toEqual(['run-local'])
    // F2: the whole batch shares ONE durable write, not one per record.
    expect(flush).toHaveBeenCalledExactlyOnceWith()

    // An already-orphaned record still deletes through the native owner fence.
    const orphanState = makeState()
    expect(
      cascadeDeleteAutomations(
        operations(orphanState),
        automationsForRemovedRepo(orphanState, 'desktop', 'repo-ssh')
      ).sort()
    ).toEqual(['a-orphan', 'a-ssh-live'])
    expect((orphanState.automations ?? []).some((entry) => entry.id === 'a-orphan')).toBe(false)

    // An empty affected set is a no-op and never flushes.
    const emptyState = makeState()
    const emptyFlush = vi.fn()
    expect(cascadeDeleteAutomations(operations(emptyState, emptyFlush), [])).toEqual([])
    expect(emptyState.automations).toHaveLength(7)
    expect(emptyFlush).not.toHaveBeenCalled()
  })
})
