import { describe, expect, it } from 'vitest'
import {
  collapseDuplicateTaskProjectGroups,
  getCanonicalProjectFingerprint,
  getDefaultTaskRepoSelection,
  getTaskProjectPickerGroups,
  getTaskRepoProjectKey,
  normalizeTaskRepoSelection,
  type TaskRepo,
  type TaskProjectPickerGroup
} from './task-repo-selection'

type RepoFields = TaskRepo & { displayName?: string; path?: string }

function githubRepo(
  id: string,
  owner: string,
  repo: string,
  path: string,
  addedAt = 0
): RepoFields {
  return {
    id,
    kind: 'git',
    displayName: repo,
    path,
    upstream: null,
    repoIcon: null,
    addedAt,
    gitRemoteIdentity: {
      canonicalKey: `github.com/${owner}/${repo}`,
      remoteName: 'origin',
      remoteUrl: `https://github.com/${owner}/${repo}`
    }
  }
}

function snapshotRepo(id: string, displayName: string, path: string): RepoFields {
  // A stopped host's saved catalog row keeps only id/path/displayName/badge/addedAt/kind — no remote identity.
  return { id, kind: 'git', displayName, path, addedAt: 0 }
}

function group(
  projectKey: string,
  repo: RepoFields,
  sources: RepoFields[] = [repo]
): TaskProjectPickerGroup<RepoFields> {
  return { projectKey, repo, sources: [...sources] }
}

describe('getCanonicalProjectFingerprint', () => {
  it('treats a provider identity and its canonical remote as the same project', () => {
    expect(getCanonicalProjectFingerprint('github:owner/repo')).toBe('remote:owner/repo')
    expect(getCanonicalProjectFingerprint('git:github.com/owner/repo')).toBe('remote:owner/repo')
    expect(getCanonicalProjectFingerprint('github:Owner/Repo')).toBe('remote:owner/repo')
  })

  it('keeps a GHES host so same-name owners on different hosts never collapse', () => {
    expect(getCanonicalProjectFingerprint('github:ghe.corp.com/owner/repo')).toBe(
      'remote:ghe.corp.com/owner/repo'
    )
    expect(getCanonicalProjectFingerprint('git:ghe.corp.com/owner/repo')).toBe(
      'remote:ghe.corp.com/owner/repo'
    )
    expect(getCanonicalProjectFingerprint('git:codehub.example.com/owner/repo')).toBe(
      'remote:codehub.example.com/owner/repo'
    )
  })

  it('returns null for a host-local (remote-less) fallback key', () => {
    expect(getCanonicalProjectFingerprint('repo:abc')).toBeNull()
  })
})

describe('collapseDuplicateTaskProjectGroups', () => {
  it('merges the provider-identity and canonical-remote encodings of one project', () => {
    const local = githubRepo('local', 'owner', 'builder-workbench', 'D:/ws/builder-workbench')
    const groups = [
      group('github:owner/builder-workbench', local),
      group('git:github.com/owner/builder-workbench', {
        ...local,
        id: 'twin'
      })
    ]
    const merged = collapseDuplicateTaskProjectGroups(groups)
    expect(merged).toHaveLength(1)
    expect(merged[0]!.sources.map((s) => s.id).sort()).toEqual(['local', 'twin'])
  })

  it('folds a remote-less snapshot twin into the resolved project of the same name + folder', () => {
    const local = githubRepo('local', 'owner', 'builder-workbench', 'D:/ws/builder-workbench')
    const snap = snapshotRepo('snap', 'builder-workbench', '/home/u/ws/builder-workbench')
    const merged = collapseDuplicateTaskProjectGroups([
      group('github:owner/builder-workbench', local),
      group('repo:snap', snap)
    ])
    expect(merged).toHaveLength(1)
    expect(merged[0]!.projectKey).toBe('github:owner/builder-workbench')
    expect(merged[0]!.sources.map((s) => s.id).sort()).toEqual(['local', 'snap'])
  })

  it('keeps two remote-less rows apart when the folder basename differs', () => {
    const local = githubRepo('local', 'owner', 'builder-workbench', 'D:/ws/builder-workbench')
    const snap = snapshotRepo('snap', 'builder-workbench', '/home/u/ws/another-checkout')
    const merged = collapseDuplicateTaskProjectGroups([
      group('github:owner/builder-workbench', local),
      group('repo:snap', snap)
    ])
    expect(merged).toHaveLength(2)
  })

  it('does not merge genuinely different projects that merely share a display name', () => {
    const mine = githubRepo('mine', 'me', 'builder-workbench', 'D:/ws/builder-workbench')
    const fork = githubRepo('fork', 'other', 'builder-workbench', 'D:/ws/fork')
    const merged = collapseDuplicateTaskProjectGroups([
      group('github:me/builder-workbench', mine),
      group('github:other/builder-workbench', fork)
    ])
    expect(merged).toHaveLength(2)
  })
})

describe('getTaskProjectPickerGroups keeps host twins of one repo together', () => {
  it('still groups two rows that share one identity key into a single row with both sources', () => {
    const a = githubRepo('a', 'owner', 'builder-workbench', 'D:/ws/builder-workbench', 10)
    const b = githubRepo('b', 'owner', 'builder-workbench', 'D:/ws/builder-workbench', 20)
    const groups = getTaskProjectPickerGroups([a, b])
    expect(groups).toHaveLength(1)
    expect(groups[0]!.sources).toHaveLength(2)
  })
})

describe('repo-level selection semantics are unchanged (#848 A: display-only)', () => {
  it('keeps a remote-less twin on its host-local key and still selectable by repo id', () => {
    const local = githubRepo('local', 'owner', 'builder-workbench', 'D:/ws/builder-workbench')
    const snap = snapshotRepo('snap', 'builder-workbench', '/home/u/ws/builder-workbench')
    expect(getTaskRepoProjectKey(snap)).toBe('repo:snap')

    const repos = [local, snap]
    const selected = normalizeTaskRepoSelection(repos, new Set(['local', 'snap']))
    // Repo-level keys stay distinct, so both selections survive — the picker just shows them as one row.
    expect([...selected].sort()).toEqual(['local', 'snap'])

    const defaults = getDefaultTaskRepoSelection(repos)
    expect(defaults.size).toBe(2)
  })
})
