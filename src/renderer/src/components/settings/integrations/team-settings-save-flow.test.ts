import { describe, expect, it, vi } from 'vitest'
import type { TeamDirectory } from '../../../../../shared/team-directory'
import { executeTeamSettingsSave } from '@/workbench/team-settings-save-flow'

function makeDirectory(overrides?: Partial<TeamDirectory>): TeamDirectory {
  return {
    schema_version: 1,
    team_group_id: '100001',
    team_space_id: '200001',
    identity_source: 'welink-cli',
    hosts: [
      {
        member_id: 'member_a',
        name: 'Member A',
        orca_endpoint: 'orca://pair/demo-host-old',
        identity_source: 'welink-cli'
      }
    ],
    projects: [],
    ...overrides
  }
}

describe('executeTeamSettingsSave real interaction flows (Items ② & ⑤)', () => {
  it('mixed save (host edited + project checked in either order) writes host, registers project, and syncs hosts with latest confirmed directory', async () => {
    let remoteDirectory = makeDirectory()
    let remoteFileId = 'file-1'
    const syncedDirectories: TeamDirectory[] = []
    const hostWrittenSpy = vi.fn()
    const notifySpy = vi.fn()

    const editedDirectory = makeDirectory({
      hosts: [
        {
          member_id: 'member_a',
          name: 'Member A',
          orca_endpoint: 'orca://pair/demo-host-new',
          identity_source: 'welink-cli'
        }
      ]
    })

    const result = await executeTeamSettingsSave({
      directory: editedDirectory,
      baseFileId: remoteFileId,
      editedLocally: true,
      selectedProjectIds: ['repo-1'],
      availableProjectIds: new Set(['repo-1']),
      sharedProjectIds: new Set(),
      writeDirectory: async (dir) => {
        remoteDirectory = dir
        remoteFileId = 'file-2'
        return { fileId: remoteFileId }
      },
      registerProjects: async () => {
        // Simulates writeTeamProjectRegistrations reading remote host update, merging repo-1, writing, and reading back.
        const confirmedDir: TeamDirectory = {
          ...remoteDirectory,
          projects: [
            ...remoteDirectory.projects,
            {
              repo_id: 'git:demo/repo-1',
              name: 'repo-1',
              source: { member_id: 'member_a', local_repo_id: 'repo-1' }
            }
          ]
        }
        remoteDirectory = confirmedDir
        remoteFileId = 'file-3'
        return {
          ok: true,
          confirmed: { directory: confirmedDir, fileId: remoteFileId, currentMemberId: 'member_a' },
          registeredIds: ['repo-1']
        }
      },
      onHostWritten: hostWrittenSpy,
      onNotifyChanged: notifySpy,
      onSyncHosts: (dir) => syncedDirectories.push(dir)
    })

    expect(result.outcome).toBe('saved')
    expect(result.hostSaved).toBe(true)
    expect(result.projectsRegistered).toBe(true)
    expect(hostWrittenSpy).toHaveBeenCalledWith(editedDirectory, 'file-2')
    expect(notifySpy).toHaveBeenCalledTimes(1)
    // Item ⑤: onSyncHosts must receive the latest confirmed directory (both updated host AND registered project).
    expect(syncedDirectories).toHaveLength(1)
    expect(syncedDirectories[0].hosts[0].orca_endpoint).toBe('orca://pair/demo-host-new')
    expect(syncedDirectories[0].projects).toHaveLength(1)
    expect(syncedDirectories[0].projects[0].repo_id).toBe('git:demo/repo-1')
    // Reload/readback state matches both host and registered project.
    expect(remoteDirectory).toEqual(result.latestDirectory)
  })

  it('partial success (host write succeeds, project registration fails) notifies/syncs saved host, reports partial banner, and preserves selections for safe retry', async () => {
    let remoteDirectory = makeDirectory()
    let selectedProjectIds = ['repo-1']
    let regAttempt = 0
    const notifySpy = vi.fn()
    const syncSpy = vi.fn()

    const editedDirectory = makeDirectory({
      hosts: [
        {
          member_id: 'member_a',
          name: 'Member A',
          orca_endpoint: 'orca://pair/demo-host-saved',
          identity_source: 'welink-cli'
        }
      ]
    })

    const first = await executeTeamSettingsSave({
      directory: editedDirectory,
      baseFileId: 'file-1',
      editedLocally: true,
      selectedProjectIds,
      availableProjectIds: new Set(['repo-1']),
      sharedProjectIds: new Set(),
      writeDirectory: async (dir) => {
        remoteDirectory = dir
        return { fileId: 'file-2' }
      },
      registerProjects: async () => {
        regAttempt += 1
        return { ok: false, registeredIds: [] }
      },
      onHostWritten: () => {},
      onNotifyChanged: notifySpy,
      onSyncHosts: syncSpy
    })

    expect(first.outcome).toBe('partial')
    expect(first.hostSaved).toBe(true)
    if (first.outcome === 'partial') {
      expect(first.errorBanner).toContain('主机配置已保存到群空间')
      expect(first.errorBanner).toContain('已保留你的项目勾选')
    }
    expect(notifySpy).toHaveBeenCalledTimes(1)
    expect(syncSpy).toHaveBeenCalledTimes(1)
    // Selections were NOT cleared on failure.
    expect(selectedProjectIds).toEqual(['repo-1'])

    // Safe retry now that host is already saved (editedLocally=false): registers project cleanly.
    const retry = await executeTeamSettingsSave({
      directory: remoteDirectory,
      baseFileId: 'file-2',
      editedLocally: false,
      selectedProjectIds,
      availableProjectIds: new Set(['repo-1']),
      sharedProjectIds: new Set(),
      writeDirectory: vi.fn(),
      registerProjects: async () => {
        regAttempt += 1
        const confirmedDir: TeamDirectory = {
          ...remoteDirectory,
          projects: [
            {
              repo_id: 'git:demo/repo-1',
              name: 'repo-1',
              source: { member_id: 'member_a', local_repo_id: 'repo-1' }
            }
          ]
        }
        remoteDirectory = confirmedDir
        selectedProjectIds = []
        return {
          ok: true,
          confirmed: { directory: confirmedDir, fileId: 'file-3', currentMemberId: 'member_a' },
          registeredIds: ['repo-1']
        }
      },
      onHostWritten: () => {},
      onNotifyChanged: notifySpy,
      onSyncHosts: syncSpy
    })

    expect(regAttempt).toBe(2)
    expect(retry.outcome).toBe('saved')
    expect(selectedProjectIds).toEqual([])
    expect(remoteDirectory.projects).toHaveLength(1)
  })

  it('host write failure aborts before project registration and preserves both host edits and project selections', async () => {
    const registerSpy = vi.fn()
    const notifySpy = vi.fn()

    const result = await executeTeamSettingsSave({
      directory: makeDirectory(),
      baseFileId: 'file-1',
      editedLocally: true,
      selectedProjectIds: ['repo-1'],
      availableProjectIds: new Set(['repo-1']),
      sharedProjectIds: new Set(),
      writeDirectory: async () => {
        throw new Error('团队目录刚被其他成员更新，你的修改没有保存。')
      },
      registerProjects: registerSpy,
      onHostWritten: () => {},
      onNotifyChanged: notifySpy,
      onSyncHosts: () => {}
    })

    expect(result.outcome).toBe('failed')
    expect(result.hostSaved).toBe(false)
    if (result.outcome === 'failed') {
      expect(result.errorBanner).toContain('团队目录刚被其他成员更新')
    }
    expect(registerSpy).not.toHaveBeenCalled()
    expect(notifySpy).not.toHaveBeenCalled()
  })
})
