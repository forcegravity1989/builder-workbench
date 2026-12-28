import { describe, expect, it } from 'vitest'
import {
  collapseDuplicateTaskProjectGroups,
  getAllTaskPickerRepoIds,
  getCanonicalProjectFingerprint,
  getInitialTaskRepoSelection,
  getTaskProjectPickerGroups,
  getTaskRepoProjectKey,
  normalizeTaskRepoSelection,
  type TaskProjectPickerGroup,
  type TaskRepo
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

// A stopped host's saved catalog row keeps only id/path/displayName/badge/addedAt/kind — no remote identity.
function snapshotRepo(id: string, displayName: string, path: string): RepoFields {
  return { id, kind: 'git', displayName, path, addedAt: 0 }
}

function group(
  projectKey: string,
  repo: RepoFields,
  sources: RepoFields[] = [repo]
): TaskProjectPickerGroup<RepoFields> {
  return { projectKey, repo, sources: [...sources] }
}

describe('project picker dedupe (#848)', () => {
  it('canonicalises provider + canonical-remote keys to one fingerprint, keeps GHES host, host-local is null', () => {
    expect(getCanonicalProjectFingerprint('github:owner/repo')).toBe('remote:owner/repo')
    expect(getCanonicalProjectFingerprint('git:github.com/owner/repo')).toBe('remote:owner/repo')
    expect(getCanonicalProjectFingerprint('github:ghe.corp.com/o/r')).toBe(
      'remote:ghe.corp.com/o/r'
    )
    expect(getCanonicalProjectFingerprint('git:ghe.corp.com/o/r')).toBe('remote:ghe.corp.com/o/r')
    expect(getCanonicalProjectFingerprint('git:codehub.example.com/o/r')).toBe(
      'remote:codehub.example.com/o/r'
    )
    expect(getCanonicalProjectFingerprint('repo:abc')).toBeNull()
  })

  it('merges the provider-identity and canonical-remote encodings of one project into one row', () => {
    const local = githubRepo('local', 'owner', 'builder-workbench', 'D:/ws/builder-workbench')
    const merged = collapseDuplicateTaskProjectGroups([
      group('github:owner/builder-workbench', local),
      group('git:github.com/owner/builder-workbench', { ...local, id: 'twin' })
    ])
    expect(merged).toHaveLength(1)
    expect(merged[0]!.sources.map((s) => s.id).sort()).toEqual(['local', 'twin'])
  })

  it('folds a certified snapshot twin into a same-name project (select-all covers both), but leaves an uncertified remote-less row apart', () => {
    const local = githubRepo('local', 'owner', 'builder-workbench', 'D:/ws/builder-workbench')
    const snap = snapshotRepo('snap', 'builder-workbench', '/home/u/ws/builder-workbench')
    const repos = [local, snap]

    const folded = getTaskProjectPickerGroups(repos, new Set(), (repo) => repo.id === 'snap')
    expect(folded).toHaveLength(1)
    expect(getAllTaskPickerRepoIds(folded).sort()).toEqual(['local', 'snap'])

    // No certification (e.g. an ordinary remote-less local repo) → do not fold by name+folder alone.
    expect(getTaskProjectPickerGroups(repos)).toHaveLength(2)
  })

  it('never merges genuinely different projects that share a display name or folder basename', () => {
    const mine = githubRepo('mine', 'me', 'builder-workbench', 'D:/ws/builder-workbench')
    const fork = githubRepo('fork', 'other', 'builder-workbench', 'D:/ws/fork')
    const differentBasenameSnap = snapshotRepo('snap', 'builder-workbench', '/home/u/ws/other')
    const groups = collapseDuplicateTaskProjectGroups(
      [
        group('github:me/builder-workbench', mine),
        group('github:other/builder-workbench', fork),
        group('repo:snap', differentBasenameSnap)
      ],
      new Set(),
      () => true
    )
    expect(groups).toHaveLength(3)
  })

  it('leaves the repo-level selection semantics untouched (key, normalize, default)', () => {
    const local = githubRepo('local', 'owner', 'builder-workbench', 'D:/ws/builder-workbench')
    const snap = snapshotRepo('snap', 'builder-workbench', '/home/u/ws/builder-workbench')
    expect(getTaskRepoProjectKey(snap)).toBe('repo:snap')
    expect(
      [...normalizeTaskRepoSelection([local, snap], new Set(['local', 'snap']))].sort()
    ).toEqual(['local', 'snap'])
    expect(getInitialTaskRepoSelection([local, snap], undefined, undefined).size).toBe(2)
  })
})
