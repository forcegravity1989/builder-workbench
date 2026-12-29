import { linkedProjectSource, repoTeamSourceKey, workspaceTeamScope } from './team-project-sources'
import { gitHubIdentityForTaskReference, resolveReferenceRepo } from './task-reference-repo'
import { projectTaskRepos } from './shared-task-selection'
import { expect, it, vi } from 'vitest'
import { projectMaterialRepoId } from '../../../shared/workbench/project-material'
import { useAppStore } from '@/store'
import { taskMemberWorkspaceTarget } from './scoped-task-workspace'
import { taskSourceParent, taskSourceRepos } from './project-task-sources'
import type { Repo } from '../../../shared/repository/repo-types'
import { projectHostSetupProjectionFromRepos } from '../../../shared/project/host-setup/project-host-setup-projection'
import {
  nativeProjectManifest,
  normalizeProjectRepositories,
  projectExecutionRepos,
  projectRepositoryKey
} from '../../../shared/workbench/team-project'
import { resolveProjectSource } from './project-source-resolution'
import type { Worktree } from '../../../shared/worktree/types'
import {
  versionCatalogSources,
  versionCatalogSourceKey,
  versionCatalogSshTargetId,
  versionCatalogWorktrees,
  versionCatalogFingerprint
} from './version-catalog-source'
import {
  collectVersionCatalogWorkspaces,
  mergeVersionCatalog
} from '../../../shared/workbench/version-catalog'
import { mergeProjectVersions, type CatalogSource } from './project-version-catalog-merge'
import {
  retainUnavailableCatalogSources,
  type CatalogGoalSource
} from './version-catalog-retention'

function repo(id: string, hostId: Repo['executionHostId'], owner = 'acme'): Repo {
  const canonicalKey = `github.com/${owner}/app`
  return {
    id,
    path: `/work/${id}`,
    displayName: 'app',
    badgeColor: '#000',
    addedAt: 1,
    executionHostId: hostId,
    upstream: { owner: 'acme', repo: 'app' },
    gitRemoteIdentity: {
      canonicalKey,
      remoteName: 'origin',
      remoteUrl: `https://${canonicalKey}.git`
    }
  }
}

it('orders drafts across same-repo workspaces without replacing an unavailable material source', () => {
  const source = (registration: Repo, versions: [string, number][]): CatalogSource => {
    const worktrees = versions.map(
      ([version, createdAt]) =>
        ({
          id: version,
          repoId: registration.id,
          hostId: registration.executionHostId,
          createdAt,
          workbenchVersionBinding: { schema: 1, version, workflow: 'plan' }
        }) as Worktree
    )
    const entries = mergeVersionCatalog({
      committed: { records: [], problems: [] },
      goalsByVersion: new Map(
        versions.map(([version]) => [version, [{ goalId: 'g1', title: registration.id }]])
      ),
      drafts: versions.map(([version]) => ({
        version,
        cycleId: registration.id,
        revision: registration.id
      })),
      workspaces: collectVersionCatalogWorkspaces(worktrees, [registration.id])
    })
    return {
      repo: registration,
      state: {
        scope: null,
        home: null,
        worktrees,
        repoIds: [registration.id],
        planTrees: [],
        catalog: { entries, problems: [] },
        loading: false,
        error: null,
        materialReady: true,
        materialError: null,
        planOrderPending: false,
        reload: () => {}
      }
    }
  }
  const local = source(repo('local', 'local'), [['v1.0', 30]])
  const peer = source(repo('peer', 'runtime:peer'), [
    ['v1.0', 10],
    ['v1.1', 20]
  ])
  const selectSource = (candidates: Repo[]) => candidates[0]
  const [peerOnly, shared] = mergeProjectVersions([local, peer], local, undefined, selectSource)
  expect([peerOnly.entry.version, shared.entry.version]).toEqual(['v1.1', 'v1.0'])
  expect(shared.entry.workspaces.map((tree) => tree.hostId)).toEqual(['local', 'runtime:peer'])
  expect(shared.entry.goals.map((goal) => goal.title)).toEqual(['local'])
  expect(shared.goalWorktrees).toEqual(local.state.worktrees)
  expect(peerOnly.source).toBe(peer)

  const unavailable = { ...local, state: { ...local.state, materialReady: false } }
  const preferredPeer = { version: 'v1.1', repoId: 'peer', hostId: 'runtime:peer' as const }
  const peerVersion = (preference?: Parameters<typeof mergeProjectVersions>[2]) =>
    mergeProjectVersions([unavailable, peer], unavailable, preference, selectSource).find(
      (row) => row.entry.version === 'v1.1'
    )
  expect(peerVersion()).toMatchObject({ source: null, entry: { state: 'working', goals: [] } })
  expect(peerVersion(preferredPeer)?.source).toBe(peer)
  expect(peerVersion({ ...preferredPeer, repoId: 'removed' })?.source).toBeNull()

  peer.state.catalog!.entries[0].planEnteredAt = 25
  const adopted = mergeProjectVersions([local, peer], local, undefined, selectSource).find(
    (row) => row.entry.version === 'v1.0'
  )!
  expect(adopted.entry).toMatchObject({ version: 'v1.0', planEnteredAt: 25 })
  expect(adopted.source).toBe(local)

  {
    const mergedRepo = repo('merged', 'local')
    const unmergedRepo = repo('unmerged', 'runtime:peer')
    const mergedEntry = mergeVersionCatalog({
      committed: {
        records: [
          {
            version: 'v1.0',
            cycleId: 'merged-cycle',
            sourceCommit: 'a'.repeat(40),
            revision: 'merged-revision',
            workflow: 'plan',
            committedAt: '2026-11-18T12:00:00Z'
          }
        ],
        problems: []
      },
      drafts: [{ version: 'v1.0', cycleId: 'merged-cycle', revision: 'draft-revision' }],
      workspaces: collectVersionCatalogWorkspaces(
        [
          {
            id: 'merged-plan',
            repoId: mergedRepo.id,
            hostId: mergedRepo.executionHostId,
            createdAt: 1,
            workbenchVersionBinding: { schema: 1, version: 'v1.0', workflow: 'plan' }
          } as Worktree
        ],
        [mergedRepo.id]
      )
    })[0]
    const unmergedEntry = mergeVersionCatalog({
      committed: { records: [], problems: [] },
      workspaces: collectVersionCatalogWorkspaces(
        [
          {
            id: 'unmerged-plan',
            repoId: unmergedRepo.id,
            hostId: unmergedRepo.executionHostId,
            createdAt: 999,
            workbenchVersionBinding: { schema: 1, version: 'v1.1', workflow: 'plan' }
          } as Worktree
        ],
        [unmergedRepo.id]
      )
    })[0]
    const source = (registration: Repo, entry: typeof mergedEntry): CatalogSource => ({
      repo: registration,
      state: {
        scope: null,
        home: null,
        worktrees: [],
        repoIds: [registration.id],
        planTrees: [],
        catalog: { entries: [entry], problems: [] },
        loading: false,
        error: null,
        materialReady: true,
        materialError: null,
        planOrderPending: false,
        reload: () => {}
      }
    })
    const ordered = mergeProjectVersions(
      [source(mergedRepo, mergedEntry), source(unmergedRepo, unmergedEntry)],
      null,
      undefined,
      (candidates) => candidates[0]
    )
    expect(ordered.map(({ entry }) => entry.version)).toEqual(['v1.1', 'v1.0'])
    expect(ordered[1].entry).toMatchObject({
      mergeStatus: 'merged',
      draft: { revision: 'draft-revision' }
    })

    const unreadableRepo = repo('unreadable', 'runtime:other')
    const unreadableEntry = {
      ...unmergedEntry,
      version: 'v1.2',
      mergeStatus: 'unknown' as const,
      problems: [{ workflow: 'plan' as const, code: 'history-unavailable', message: 'unreadable' }]
    }
    const withUnreadable = mergeProjectVersions(
      [source(unmergedRepo, unmergedEntry), source(unreadableRepo, unreadableEntry)],
      null,
      undefined,
      (candidates) => candidates[0]
    )
    expect(withUnreadable.find(({ entry }) => entry.version === 'v1.2')?.entry.mergeStatus).toBe(
      'unknown'
    )

    const acceptedLocalEntry = mergeVersionCatalog({
      committed: {
        records: [
          {
            version: 'v1.1',
            cycleId: 'accepted-cycle',
            sourceCommit: 'b'.repeat(40),
            revision: 'accepted-plan-rev',
            workflow: 'plan',
            committedAt: '2026-11-18T12:00:00Z'
          },
          {
            version: 'v1.1',
            cycleId: 'accepted-cycle',
            sourceCommit: 'b'.repeat(40),
            revision: 'accepted-rev',
            workflow: 'acceptance',
            committedAt: '2026-11-19T12:00:00Z'
          }
        ],
        problems: []
      },
      workspaces: []
    })[0]
    const peerLeftoverEntry = mergeVersionCatalog({
      committed: { records: [], problems: [] },
      workspaces: [
        {
          worktreeId: 'peer-v11-leftover',
          instanceId: null,
          hostId: unmergedRepo.executionHostId ?? null,
          runtimeOwnerEnvironmentId: null,
          createdAt: 100,
          binding: { schema: 1, version: 'v1.1', workflow: 'goal', goalId: 'G1' }
        }
      ]
    })[0]
    const localAcceptedSource = source(mergedRepo, acceptedLocalEntry)
    const mergedAccepted = mergeProjectVersions(
      [localAcceptedSource, source(unmergedRepo, peerLeftoverEntry)],
      localAcceptedSource,
      undefined,
      (candidates) => candidates[0]
    ).find(({ entry }) => entry.version === 'v1.1')!
    expect(mergedAccepted.entry.state).toBe('retired')
    expect(mergedAccepted.entry.workspaces).toHaveLength(1)
  }
})

it('uses the same checkout identity, then Orca host preference when no local copy exists', () => {
  const peer = repo('peer', 'runtime:peer')
  const other = repo('other', 'runtime:other')
  const fork = {
    ...repo('fork', 'local', 'contributor'),
    gitRemoteIdentity: {
      canonicalKey: 'github.com/acme/app',
      remoteName: 'upstream',
      remoteUrl: 'https://github.com/acme/app.git',
      originUrl: 'https://github.com/contributor/app.git'
    }
  }
  const local = repo('local', 'local')
  const repos = [peer, other, fork]
  const { projects, setups } = projectHostSetupProjectionFromRepos(repos)
  const state = {
    repos,
    projects: [...projects],
    projectHostSetups: [...setups],
    workspaceHostScope: 'runtime:other' as const,
    runtimeEnvironments: [{ id: 'peer' }, { id: 'other' }]
  }
  expect(resolveProjectSource(state, peer)).toBe(other)
  expect(resolveProjectSource(state, peer, true)).toBeNull()
  expect(resolveProjectSource({ ...state, repos: [...repos, local] }, peer)).toBe(local)

  // A folder can contain that same local checkout plus a path-only fork of the same upstream.
  const anchor: Repo = { ...repo('parent', 'local'), kind: 'folder', gitRemoteIdentity: undefined }
  const projection = projectHostSetupProjectionFromRepos([anchor])
  const project = {
    ...projection.projects[0],
    members: [
      { id: 'registered', kind: 'git' as const, repoId: local.id, displayName: 'Web' },
      {
        id: 'from-disk',
        kind: 'git' as const,
        displayName: 'Fork',
        sourcePath: fork.path,
        gitRemoteIdentity: fork.gitRemoteIdentity
      }
    ]
  }
  vi.stubEnv('VITE_WORKBENCH_SHELL', '1')
  try {
    const catalog = {
      repos: [anchor, local],
      projects: [project],
      projectHostSetups: [...projection.setups]
    }
    const sources = taskSourceRepos(catalog)
    expect(sources.map((row) => row.path)).toEqual([anchor.path, local.path, fork.path])
    expect(taskSourceParent(sources[2])).toBe(anchor)
    const previous = useAppStore.getState().projectHostSetups
    try {
      useAppStore.setState({ projectHostSetups: catalog.projectHostSetups })
      expect(taskMemberWorkspaceTarget(sources[2], undefined, 18, 'github')).toEqual({
        initialRepoId: anchor.id,
        initialWorkspaceTarget: {
          projectId: project.id,
          hostId: 'local',
          projectHostSetupId: projection.setups[0].id
        }
      })
      expect(taskMemberWorkspaceTarget(local, undefined, 18, 'github')).toEqual({})
    } finally {
      useAppStore.setState({ projectHostSetups: previous })
    }
    expect(taskSourceRepos(catalog)).toBe(sources)
    expect(taskSourceRepos({ ...catalog, repos: [...catalog.repos, fork] })).toEqual([
      anchor,
      local,
      fork
    ])
    expect(taskSourceRepos({ ...catalog, projects: [] })).toBe(catalog.repos)
  } finally {
    vi.unstubAllEnvs()
  }
  const sameIdPeer = repo(local.id, 'runtime:peer', 'unrelated')
  const inventory = (rows: Repo[]) =>
    nativeProjectManifest(anchor, rows, [project], projection.setups)
  expect(inventory([sameIdPeer, local])).toEqual({
    schema_version: 1,
    name: project.displayName,
    repositories: ['github.com/acme/app', 'github.com/contributor/app']
  })
  const clone = { ...repo('second', 'local'), addedAt: 2 }
  const remaining = (rows: Repo[]) =>
    nativeProjectManifest(
      anchor,
      rows,
      [{ ...project, members: project.members.slice(0, 1) }],
      projection.setups
    )
  expect(remaining([local])).toBeNull()
  expect(
    remaining([local, { ...local, id: projectMaterialRepoId(anchor.id) }])?.repositories
  ).toEqual(['github.com/acme/app'])
  expect(projectExecutionRepos({ repositories: ['github.com/Acme/App'] }, [local, fork])).toEqual([
    local
  ])
  expect(
    normalizeProjectRepositories(['github.com:443/Acme/App', 'codehub.example.com:222/Acme/App'])
  ).toEqual(['github.com/acme/app', 'codehub.example.com/Acme/App'])
  const manifest = inventory([sameIdPeer, local])!
  const sharedId = '12345678-1234-4123-abcd-123456789012'
  const addresses = new Map([[sharedId, anchor.id]])
  expect(linkedProjectSource(sharedId, addresses, [sameIdPeer, local]).anchorId).toBeUndefined()
  expect(linkedProjectSource(sharedId, addresses, [anchor]).anchor).toBe(anchor)
  const scope = (validUntil: number) =>
    workspaceTeamScope(
      {
        binding: { groupId: 'team', spaceId: 'space', name: 'team' },
        directory: { hosts: [], projects: [{ repo_id: `monica:project:${sharedId}` }] },
        failed: false
      },
      [local, peer, sameIdPeer, anchor],
      [{ id: 'local:parent', repositories: manifest.repositories, validUntil }],
      addresses,
      new Map()
    )
  expect(scope(Infinity).sources).toEqual(
    new Set([repoTeamSourceKey(anchor), repoTeamSourceKey(local)])
  )
  expect(scope(Infinity).singles.size).toBe(0)
  expect(scope(0).sources.has(repoTeamSourceKey(local))).toBe(false)
  const windows = { ...local, path: 'D:/Code/Web' }
  const duplicate = {
    id: 'rescan',
    kind: 'git' as const,
    displayName: 'Web',
    sourcePath: 'd:\\code\\web\\',
    gitRemoteIdentity: local.gitRemoteIdentity ?? undefined
  }
  const rescan = (extra: typeof duplicate, members = project.members) => {
    const observed: string[] = []
    const result = nativeProjectManifest(
      anchor,
      [sameIdPeer, windows],
      [{ ...project, members: [...members, extra] }],
      projection.setups,
      (path) => observed.push(path)
    )
    return { result, observed }
  }
  expect(rescan(duplicate)).toEqual({ result: manifest, observed: [windows.path, fork.path] })
  expect(rescan(duplicate, project.members.slice(0, 1)).result).toBeNull()
  expect(rescan({ ...duplicate, sourcePath: 'D:/Code/Another' }).result).toBeNull()
  expect(
    rescan({
      ...duplicate,
      gitRemoteIdentity: repo('other', 'local', 'other').gitRemoteIdentity ?? undefined
    }).result
  ).toBeNull()
  expect(
    projectExecutionRepos(manifest, [
      peer,
      sameIdPeer,
      local,
      fork,
      anchor,
      clone,
      repo('elsewhere', 'local', 'other')
    ])
  ).toEqual([local, fork, clone])
  expect(
    projectExecutionRepos({ repositories: ['github.com/acme/app'] }, [fork, peer, clone])
  ).toEqual([clone])
  expect(projectTaskRepos(manifest, [peer, clone, local, fork])).toEqual([local, fork])
  expect(projectTaskRepos(manifest, [peer, clone])).toEqual([clone])
  expect(inventory([sameIdPeer])).toBeNull()
  expect(
    projectRepositoryKey({
      gitRemoteIdentity: {
        ...fork.gitRemoteIdentity,
        originUrl: 'https://github.com:8443/contributor/app.git'
      }
    })
  ).toBe('github.com/contributor/app')
  const ssh = {
    ...repo('codehub-ssh', 'local'),
    gitRemoteIdentity: {
      remoteName: 'origin',
      remoteUrl: 'ssh://git@codehub.example.com:2222/group/repo.git',
      canonicalKey: 'codehub.example.com/group/repo'
    }
  }
  expect(projectRepositoryKey(ssh)).toBe('codehub.example.com/group/repo')
  expect(normalizeProjectRepositories(['codehub.example.com:2222/group/repo'])).toEqual([
    'codehub.example.com/group/repo'
  ])
  expect(() =>
    normalizeProjectRepositories([
      'codehub.example.com:2222/group/repo',
      'codehub.example.com/group/repo'
    ])
  ).toThrow()
  expect(
    projectExecutionRepos({ repositories: ['codehub.example.com/group/repo'] }, [local, ssh])
  ).toEqual([ssh])
  expect(
    resolveReferenceRepo(
      { repos: () => [local, ssh] },
      { repoId: ssh.id, hostId: 'local', projectRepoIds: [local.id, ssh.id] },
      { provider: 'codehub', repository: 'codehub.example.com/group/repo', number: 17 }
    )
  ).toBe(ssh)

  const mixedFork = {
    ...fork,
    gitRemoteIdentity: {
      ...fork.gitRemoteIdentity,
      originUrl: 'https://github.com/Contributor/App.git'
    }
  }
  for (const repository of ['github.com/contributor/app', 'github.com/Contributor/App']) {
    expect(projectTaskRepos({ repositories: [repository] }, [local, mixedFork])).toEqual([
      mixedFork
    ])
    expect(
      resolveReferenceRepo(
        { repos: () => [local, mixedFork] },
        { repoId: local.id, hostId: 'local', projectRepoIds: [local.id, mixedFork.id] },
        { provider: 'github', repository, number: 17 }
      )
    ).toBe(mixedFork)
    expect(gitHubIdentityForTaskReference(mixedFork, repository)).toBeTruthy()
  }

  const pairedSsh: Repo = {
    ...peer,
    pairedRegistration: { hostId: 'ssh:nested%20builder' }
  }
  expect(versionCatalogSshTargetId(pairedSsh)).toBe('nested builder')
  expect(versionCatalogSshTargetId({ ...pairedSsh, connectionId: 'stale-legacy' })).toBe(
    'nested builder'
  )
  expect(versionCatalogSshTargetId({ ...peer, connectionId: ' legacy-builder ' })).toBe(
    'legacy-builder'
  )
  expect(versionCatalogSshTargetId(peer)).toBeNull()
  expect(
    versionCatalogSshTargetId({
      ...pairedSsh,
      pairedRegistration: { hostId: 'local' },
      connectionId: 'stale-legacy'
    })
  ).toBeNull()
  expect(versionCatalogSshTargetId({ ...pairedSsh, executionHostId: 'ssh:direct%20builder' })).toBe(
    'direct builder'
  )

  const sources = versionCatalogSources(repos, other.id, 'runtime:other')
  expect(sources).toEqual([other])
  expect(versionCatalogSources(repos, peer.id)).toEqual([peer, other])
  expect(versionCatalogSources(repos, peer.id, 'local')).toEqual([])
  expect(versionCatalogSourceKey([peer, other])).toBe(versionCatalogSourceKey([other, peer]))
  expect(versionCatalogSourceKey([other])).not.toBe(
    versionCatalogSourceKey([{ ...other, path: '/new' }])
  )

  const tree = (repoId: string, hostId?: Worktree['hostId']) =>
    ({
      id: 'same-tree-id',
      repoId,
      hostId,
      instanceId: 'instance-1',
      branch: 'refs/heads/bw/v1.0/plan',
      head: 'commit-1',
      isMainWorktree: true,
      workbenchVersionBinding: { schema: 1, version: 'v1.0', workflow: 'plan' }
    }) as Worktree
  const remote = tree(other.id, 'runtime:other')
  const hidden = { ...remote, id: 'hidden-plan', isMainWorktree: false }
  const candidates = { [other.id]: [remote, tree(other.id, 'runtime:peer')] }
  const detected = { [other.id]: { worktrees: [hidden] } }
  expect(versionCatalogWorktrees(repos, sources, candidates, detected)).toEqual([remote, hidden])
  const sameIdRepos = [other, { ...other, executionHostId: 'local' as const }]
  expect(
    versionCatalogWorktrees(sameIdRepos, [other], { [other.id]: [tree(other.id)] }, {})
  ).toEqual([])
  expect(
    versionCatalogWorktrees([other], [other], { [other.id]: [tree(other.id)] }, {})
  ).toHaveLength(1)
  const proxied = {
    ...remote,
    hostId: 'ssh:peer-server' as const,
    runtimeOwnerEnvironmentId: 'other'
  }
  expect(versionCatalogWorktrees(repos, sources, { [other.id]: [proxied] }, {})).toEqual([proxied])
  const secondProxy = { ...proxied, runtimeOwnerEnvironmentId: 'peer' }
  const proxyRepos = [other, { ...other, executionHostId: 'runtime:peer' as const }]
  expect(
    versionCatalogWorktrees(
      proxyRepos,
      proxyRepos,
      {
        [other.id]: [proxied, secondProxy]
      },
      {}
    )
  ).toEqual([proxied, secondProxy])

  const fingerprint = versionCatalogFingerprint([remote, hidden])
  expect(versionCatalogFingerprint([hidden, remote])).toBe(fingerprint)
  for (const change of [
    { head: 'commit-2' },
    { branch: 'refs/heads/bw/week-plan' },
    { instanceId: 'instance-2' },
    { runtimeOwnerEnvironmentId: 'peer' },
    { workbenchVersionBinding: null }
  ]) {
    expect(versionCatalogFingerprint([{ ...remote, ...change } as Worktree, hidden])).not.toBe(
      fingerprint
    )
  }
  expect(versionCatalogFingerprint([remote])).not.toBe(fingerprint)

  const drafts = ['v0.9', 'v1.0', 'v1.1'].map((version) => ({
    version,
    cycleId: version,
    revision: version
  }))
  const previousEntries = mergeVersionCatalog({
    committed: {
      records: [],
      problems: [
        {
          version: 'v1.1',
          workflow: 'plan',
          sourceCommit: 'a'.repeat(40),
          committedAt: '2026-11-17T10:00:00Z',
          code: 'history-unavailable',
          message: 'Cannot read the adopted plan'
        }
      ]
    },
    drafts
  })
  const previousSources = Object.fromEntries(
    drafts.map((draft) => [draft.version, { kind: 'draft' as const, treeKey: 'legacy', draft }])
  )
  const retained = mergeVersionCatalog({
    committed: { records: [], problems: [] },
    drafts: [drafts[2]]
  })
  const goalSources: Record<string, CatalogGoalSource> = {}
  retainUnavailableCatalogSources({
    entries: retained,
    previousEntries,
    previousSources,
    goalSources,
    availableDraftVersions: new Set(['v1.1']),
    unavailableDrafts: new Map([['legacy', new Set(['v1.0'])]]),
    historyKey: 'history',
    retainHistory: true
  })
  expect(retained.map((entry) => entry.version).sort()).toEqual(['v1.0', 'v1.1'])
  expect(retained.find((entry) => entry.version === 'v1.1')?.planEnteredAt).toBeNull()

  const acceptedPrevious = mergeVersionCatalog({
    committed: {
      records: [
        {
          version: 'v1.2',
          cycleId: 'c12',
          sourceCommit: 'c'.repeat(40),
          revision: 'acc-12',
          workflow: 'acceptance',
          committedAt: '2026-11-20T12:00:00Z'
        }
      ],
      problems: []
    }
  })
  const retainedWithLeftover = mergeVersionCatalog({
    committed: { records: [], problems: [] },
    workspaces: [
      {
        worktreeId: 'leftover-12',
        instanceId: null,
        hostId: other.executionHostId ?? null,
        runtimeOwnerEnvironmentId: null,
        binding: { schema: 1, version: 'v1.2', workflow: 'goal', goalId: 'G1' }
      }
    ]
  })
  retainUnavailableCatalogSources({
    entries: retainedWithLeftover,
    previousEntries: acceptedPrevious,
    previousSources: {},
    goalSources: {},
    availableDraftVersions: new Set(),
    unavailableDrafts: new Map(),
    historyKey: 'history',
    retainHistory: true
  })
  expect(retainedWithLeftover[0].state).toBe('retired')
})
