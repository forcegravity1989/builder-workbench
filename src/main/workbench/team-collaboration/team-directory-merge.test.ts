import { describe, expect, it } from 'vitest'
import type { TeamDirectory } from '../../../shared/team-directory'
import { mergeTeamDirectory, TEAM_DIRECTORY_WRITE_CONFLICT } from './team-directory-merge'

function directory(): TeamDirectory {
  return {
    schema_version: 1,
    identity_source: 'welink-cli',
    team_group_id: 'group',
    team_space_id: 'space',
    hosts: [
      { member_id: 'alice', name: 'Alice', identity_source: 'welink-cli' },
      { member_id: 'bob', name: 'Bob', identity_source: 'welink-cli' }
    ],
    projects: []
  }
}

const sharedId = 'monica:project:12345678-1234-4234-8234-123456789abc'

function registration(repoId: string, memberId = 'alice', localRepoId = 'checkout') {
  return { repo_id: repoId, source: { member_id: memberId, local_repo_id: localRepoId } }
}

describe('mergeTeamDirectory', () => {
  it('preserves remote fields while binding the current member and reuses an already applied revision', () => {
    const base = directory()
    const draft = structuredClone(base)
    draft.hosts[0].host_id = 'host'
    draft.hosts[0].orca_endpoint = 'endpoint'
    const latest = {
      ...directory(),
      hosts: [
        { member_id: 'alice', name: 'Alice Chen', extension: { enabled: true } },
        { member_id: 'bob', host_id: 'bob-host' }
      ],
      projects: [{ repo_id: 'legacy', labels: ['test'] }],
      metadata: { revision: 2 }
    }
    const merged = mergeTeamDirectory(base, draft, latest, 'alice')
    expect(merged).toStrictEqual({
      ...latest,
      hosts: [{ ...latest.hosts[0], host_id: 'host', orca_endpoint: 'endpoint' }, latest.hosts[1]]
    })
    expect(mergeTeamDirectory(base, draft, merged, 'alice')).toBe(merged)
  })

  it('binds a roster member whose remote host has no record yet', () => {
    const base = directory()
    const draft = structuredClone(base)
    draft.hosts[0].host_id = 'host'
    const latest = { hosts: [], projects: [] }
    expect(mergeTeamDirectory(base, draft, latest, 'alice')).toStrictEqual({
      ...base,
      hosts: [draft.hosts[0]]
    })
  })

  it('rejects a competing endpoint change or an edit to another member', () => {
    const base = directory()
    const draft = structuredClone(base)
    draft.hosts[0].host_id = 'host'
    const latest = directory()
    latest.hosts[0].orca_endpoint = 'competing-endpoint'
    expect(() => mergeTeamDirectory(base, draft, latest, 'alice')).toThrow(
      TEAM_DIRECTORY_WRITE_CONFLICT
    )
    draft.hosts[1].host_id = 'host'
    expect(() => mergeTeamDirectory(base, draft, base, 'alice')).toThrow(
      TEAM_DIRECTORY_WRITE_CONFLICT
    )
  })

  it('rejects a malformed remote record even when the draft is unchanged', () => {
    const base = directory()
    const latest = { ...base, projects: [{ repo_id: 'repo', source: { member_id: 'bob' } }] }
    expect(() => mergeTeamDirectory(base, base, latest, 'alice')).toThrow(
      TEAM_DIRECTORY_WRITE_CONFLICT
    )
  })

  it('replaces a local registration and preserves other copies of the canonical repository', () => {
    const otherCopy = registration('new', 'alice', 'other-checkout')
    const anotherMember = { ...registration('new', 'bob'), custom: 'preserved' }
    const otherProject = registration('oldest')
    const base = { ...directory(), projects: [registration('old'), otherProject, otherCopy] }
    const draft = { ...base, projects: [otherCopy, registration('new')] }
    const latest = { ...base, projects: [...base.projects, anotherMember] }
    expect(mergeTeamDirectory(base, draft, latest, 'alice')).toStrictEqual({
      ...latest,
      projects: [otherCopy, anotherMember, registration('new')]
    })
    const competing = { ...latest, projects: [registration('competing'), otherCopy, anotherMember] }
    expect(() => mergeTeamDirectory(base, draft, competing, 'alice')).toThrow(
      TEAM_DIRECTORY_WRITE_CONFLICT
    )
  })

  it('cancels only a share owned by the current member', () => {
    const base = { ...directory(), projects: [registration(sharedId)] }
    const draft = { ...base, projects: [] }
    const remoteProject = registration('another', 'bob')
    const latest = { ...base, projects: [...base.projects, remoteProject] }
    expect(mergeTeamDirectory(base, draft, latest, 'alice')).toStrictEqual({
      ...latest,
      projects: [remoteProject]
    })
    const transferred = { ...base, projects: [registration(sharedId, 'bob')] }
    expect(() => mergeTeamDirectory(base, draft, transferred, 'alice')).toThrow(
      TEAM_DIRECTORY_WRITE_CONFLICT
    )
    expect(() => mergeTeamDirectory(transferred, draft, transferred, 'alice')).toThrow(
      TEAM_DIRECTORY_WRITE_CONFLICT
    )
  })
})
