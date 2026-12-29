import { describe, expect, it } from 'vitest'
import { computeTeamSavePlan } from './team-save-plan'

describe('team-save-plan (Item 2: save-to-group-space registers checked projects)', () => {
  it('(a) preserves explicit shared-project confirmation label when multi-repo shared projects are checked', () => {
    const plan = computeTeamSavePlan({
      directoryExists: true,
      editedLocally: false,
      selectedProjectIds: ['shared-1'],
      availableProjectIds: new Set(['shared-1', 'single-1']),
      sharedProjectIds: new Set(['shared-1'])
    })
    expect(plan).toEqual({
      writeDirectoryChanges: false,
      registerSelectedProjects: true,
      requiresSharedConfirmation: true,
      pendingProjectCount: 1,
      pendingNotice: '已选 1 个待登记项目',
      saveButtonLabel: '确认登记并保存到群空间'
    })
  })

  it('(b) handles mixed host edits + checked single-repo projects in one Save flow', () => {
    const plan = computeTeamSavePlan({
      directoryExists: true,
      editedLocally: true,
      selectedProjectIds: ['single-1', 'single-2'],
      availableProjectIds: new Set(['single-1', 'single-2']),
      sharedProjectIds: new Set()
    })
    expect(plan).toEqual({
      writeDirectoryChanges: true,
      registerSelectedProjects: true,
      requiresSharedConfirmation: false,
      pendingProjectCount: 2,
      pendingNotice: '有未保存的主机更改与 2 个待登记项目',
      saveButtonLabel: '登记并保存到群空间'
    })
  })

  it('(d) is idempotent and ignores already-registered project IDs not in availableProjectIds', () => {
    const selection = {
      editedLocally: false,
      selectedProjectIds: ['already-registered-repo'],
      availableProjectIds: new Set(['other-repo']),
      sharedProjectIds: new Set<string>()
    }
    expect(
      computeTeamSavePlan({ ...selection, directoryExists: false }).writeDirectoryChanges
    ).toBe(true)
    expect(computeTeamSavePlan({ ...selection, directoryExists: true })).toEqual({
      writeDirectoryChanges: false,
      registerSelectedProjects: false,
      requiresSharedConfirmation: false,
      pendingProjectCount: 0,
      pendingNotice: null,
      saveButtonLabel: '保存到群空间'
    })
  })

  it('shows host-only notice when only host endpoints were edited', () => {
    const plan = computeTeamSavePlan({
      directoryExists: true,
      editedLocally: true,
      selectedProjectIds: [],
      availableProjectIds: new Set(['single-1']),
      sharedProjectIds: new Set()
    })
    expect(plan).toEqual({
      writeDirectoryChanges: true,
      registerSelectedProjects: false,
      requiresSharedConfirmation: false,
      pendingProjectCount: 0,
      pendingNotice: '有未保存的主机更改',
      saveButtonLabel: '保存到群空间'
    })
  })
})
