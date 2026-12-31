import { projectHostSetupProjectionFromRepos } from '../../../shared/project/host-setup/project-host-setup-projection'
import { projectSectionIndex } from './project-sections'
import { describe, expect, it } from 'vitest'
import { normalizeGitRemoteUrl } from '../../../shared/git/remotes/git-remote-identity'
import { matchTeamProjectSources, repoTeamSourceKey } from './team-project-sources'
import { standaloneWallProjects } from './wall-project-members'
import { versionCatalogSources } from './version-catalog-source'
import type { ProjectGroup } from '../../../shared/project/groups/project-group-types'
import type { Repo } from '../../../shared/repository/repo-types'
import {
  buildWallProjects,
  isWallRowVisible,
  pairedProjectId,
  unregisteredRepoAction,
  wallProjectTypeRows,
  wallProjectVisibility,
  wallProjectVersionRows
} from './workbench-wall-projects'

function repo(partial: Partial<Repo> & Pick<Repo, 'id' | 'path' | 'displayName'>): Repo {
  return {
    badgeColor: '#000',
    addedAt: 0,
    ...partial
  }
}

function group(partial: Partial<ProjectGroup> & Pick<ProjectGroup, 'id' | 'name'>): ProjectGroup {
  return {
    parentPath: null,
    parentGroupId: null,
    createdFrom: 'manual',
    tabOrder: 0,
    isCollapsed: false,
    color: null,
    createdAt: 0,
    updatedAt: 0,
    ...partial
  }
}

/** 同一远端仓身份(G3 跨主机归并的稳定判据)。 */
function appIdentity(): Repo['gitRemoteIdentity'] {
  return {
    canonicalKey: 'github.com/acme/app',
    remoteName: 'origin',
    remoteUrl: 'https://github.com/acme/app.git'
  }
}

describe('buildWallProjects', () => {
  it('aggregates group members into one wall project', () => {
    const g = group({ id: 'g1', name: 'Platform', tabOrder: 1 })
    const projects = buildWallProjects(
      [
        repo({
          id: 'a',
          path: '/a',
          displayName: 'Core',
          projectGroupId: 'g1',
          projectGroupOrder: 0,
          gitRemoteIdentity: {
            canonicalKey: 'github.com/acme/core',
            remoteName: 'origin',
            remoteUrl: 'git@github.com:acme/core.git'
          }
        }),
        repo({
          id: 'b',
          path: '/b',
          displayName: 'Docs',
          projectGroupId: 'g1',
          projectGroupOrder: 1,
          upstream: { owner: 'acme', repo: 'docs' }
        }),
        repo({ id: 'c', path: '/c', displayName: 'Solo' })
      ],
      [g]
    )
    expect(projects).toHaveLength(2)
    const platform = projects.find((p) => p.key === 'group:local::g1')
    expect(platform?.name).toBe('Platform')
    expect(platform?.repoIds).toEqual(['a', 'b'])
    expect(platform?.slots).toHaveLength(2)
    // 未分组的仓保留为独立卡片。
    const solo = projects.find((p) => p.key === 'solo:row:local::c')
    expect(solo?.name).toBe('Solo')
    expect(solo?.repoIds).toEqual(['c'])
    expect(solo?.hostIds).toEqual(['local'])
    expect(solo?.slots[0].localRepoId).toBe('c')
  })

  it('merges the same remote identity across paired hosts into one card', () => {
    const projects = buildWallProjects(
      [
        repo({ id: 'a', path: '/a', displayName: 'app', gitRemoteIdentity: appIdentity() }),
        repo({
          id: 'r1',
          path: '/remote/a',
          displayName: 'app',
          executionHostId: 'runtime:env1',
          gitRemoteIdentity: appIdentity()
        })
      ],
      [],
      { environmentIds: new Set(['env1']) }
    )
    expect(projects).toHaveLength(1)
    expect(projects[0].hostIds).toEqual(['local', 'runtime:env1'])
    expect(projects[0].repoIds).toEqual(['a', 'r1'])
    // 同一代码仓跨主机只一槽,展示与删除都落在本机注册行。
    expect(projects[0].slots).toHaveLength(1)
    expect(projects[0].slots[0].localRepoId).toBe('a')
    expect(projects[0].primaryRepoId).toBe('a')

    const copy = (id: string, address: string) =>
      repo({
        id,
        path: `/${id}`,
        displayName: 'app',
        executionHostId: `runtime:${id}`,
        projectVisibility: 'team',
        gitRemoteIdentity: {
          canonicalKey: normalizeGitRemoteUrl(`https://${address}.git`) ?? address,
          remoteName: 'origin',
          remoteUrl: `https://${address}.git`
        }
      })
    const regional = copy('a', 'codehub-dg-g.huawei.com/org/app')
    const globalCopy = copy('b', 'codehub-g.huawei.com/org/app')
    const cards = buildWallProjects(
      [
        regional,
        globalCopy,
        copy('c', 'codehub-g.huawei.com/other/app'),
        copy('d', 'codehub-dg-g.huawei.com.example.org/org/app'),
        copy('e', 'codehub-other.huawei.com/org/app')
      ],
      []
    )
    expect(cards).toHaveLength(4)
    const merged = cards.find((card) => card.repoIds.includes('a'))
    if (!merged) {
      throw new Error('Missing regional project')
    }
    expect(versionCatalogSources(merged.rows, 'b')).toEqual([regional, globalCopy])
    expect(merged.slots).toHaveLength(1)
    expect(merged.hostIds).toEqual(['runtime:a', 'runtime:b'])
    expect(wallProjectVersionRows(merged)).toEqual([regional, globalCopy])
    expect(merged.slots[0].remoteUrl).toBe('https://codehub-dg-g.huawei.com/org/app.git')

    const privateGroup = group({ id: 'private', name: 'Private', executionHostId: 'runtime:a' })
    const grouped = { ...regional, projectGroupId: 'private', projectGroupOrder: -1 }
    const registered = { ...globalCopy, displayName: 'Registered' }
    for (const sources of [
      [grouped, registered],
      [registered, grouped]
    ]) {
      const [ordinary] = buildWallProjects(sources, [privateGroup])
      expect(ordinary).toMatchObject({ group: null, primaryRepoId: sources[0].id })
      expect(ordinary.slots.map((slot) => slot.repo)).toEqual([sources[0]])
      expect(wallProjectVersionRows(ordinary)).toEqual(sources)
      const [card] = buildWallProjects(
        sources,
        [privateGroup],
        null,
        undefined,
        (row) => row === registered
      )
      expect(card).toMatchObject({ name: 'Registered', group: null, primaryRepoId: 'b' })
      expect(card.slots.map((slot) => slot.repo)).toEqual([registered])
      expect(wallProjectTypeRows(card)).toEqual([registered])
      expect(card.hostIds).toHaveLength(2)
    }
  })

  it('drops rows whose runtime host is no longer paired', () => {
    const stale = repo({
      id: 'r9',
      path: '/remote/gone',
      displayName: 'ghost',
      executionHostId: 'runtime:env-gone',
      gitRemoteIdentity: appIdentity()
    })
    // 只有已删主机的注册:整卡不上墙。
    expect(buildWallProjects([stale], [], { environmentIds: new Set(['env1']) })).toHaveLength(0)
    // 与本机注册同仓:卡在,但来源主机不含已删主机。
    const projects = buildWallProjects(
      [repo({ id: 'a', path: '/a', displayName: 'app', gitRemoteIdentity: appIdentity() }), stale],
      [],
      { environmentIds: new Set(['env1']) }
    )
    expect(projects).toHaveLength(1)
    expect(projects[0].hostIds).toEqual(['local'])
    expect(projects[0].repoIds).toEqual(['a'])
  })

  it('counts one registration per host+path when the same host re-registers a repo', () => {
    const projects = buildWallProjects(
      [
        repo({ id: 'a', path: '/a', displayName: 'app', gitRemoteIdentity: appIdentity() }),
        repo({ id: 'a-dup', path: '/a', displayName: 'app', gitRemoteIdentity: appIdentity() })
      ],
      [],
      { environmentIds: new Set() }
    )
    expect(projects).toHaveLength(1)
    expect(projects[0].repoIds).toEqual(['a'])
    expect(projects[0].slots).toHaveLength(1)
  })

  it('filters personal runtime sources before merging and keeps local classification independent', () => {
    const own = repo({
      id: 'app',
      path: '/app',
      displayName: 'App',
      gitRemoteIdentity: appIdentity()
    })
    const privateCopy = repo({ ...own, executionHostId: 'runtime:e1' })
    const sharedCopy = repo({ ...own, executionHostId: 'runtime:e2', projectVisibility: 'team' })
    const [project] = buildWallProjects([own, privateCopy, sharedCopy].filter(isWallRowVisible), [])
    expect(project.hostIds).toEqual(['local', 'runtime:e2'])
    expect(wallProjectVisibility(project)).toBe('personal')

    const personal = { ...own, projectGroupId: 'mixed' }
    const otherTeam = {
      ...personal,
      id: 'other',
      path: '/other',
      gitRemoteIdentity: undefined,
      projectVisibility: 'team' as const
    }
    const mixedGroup = group({ id: 'mixed', name: 'Personal' })
    const [personalCard, teamCard] = buildWallProjects(
      [sharedCopy, otherTeam, personal],
      [mixedGroup]
    )
    expect(personalCard.slots.map((slot) => slot.repo)).toEqual([personal])
    expect(wallProjectTypeRows(personalCard)).toEqual([personal])
    expect(teamCard).toMatchObject({ group: null, rows: [otherTeam] })
    const ssh = { ...personal, id: 'ssh', connectionId: 'ssh1' }
    const localTeam = { ...own, projectVisibility: 'team' as const }
    const [localCard] = buildWallProjects(
      [ssh, localTeam],
      [{ ...mixedGroup, executionHostId: 'ssh:ssh1' }]
    )
    expect(localCard).toMatchObject({ group: null, primaryRepoId: localTeam.id })
    expect(wallProjectVisibility(localCard)).toBe('team')

    // A merged wall card must not expand one team's membership to every copy of the repo.
    const registration = {
      repo_id: 'github.com/acme/app',
      source: { member_id: 'peer', local_repo_id: sharedCopy.id }
    }
    const selected = matchTeamProjectSources(
      {
        binding: { groupId: 'group', spaceId: 'space', name: 'Team' },
        currentMemberId: 'owner',
        environmentIdsByMember: { peer: ['e2'] },
        directory: { hosts: [], projects: [registration, registration] },
        failed: false
      },
      [own, privateCopy, sharedCopy]
    )
    expect([...selected]).toEqual([repoTeamSourceKey(sharedCopy)])
    expect(selected.has(repoTeamSourceKey(own))).toBe(false)
    expect(selected.has(repoTeamSourceKey(privateCopy))).toBe(false)

    // Loading ABC in one group cannot erase A's registration in another group.
    const [a] = buildWallProjects([{ ...own, projectVisibility: 'team' }], [])
    const [peer] = buildWallProjects([sharedCopy], [])
    const alpha = { ...a, key: `team:alpha:${a.key}` }
    const beta = { ...a, key: `team:beta:${a.key}` }
    const sections = [
      { id: 'alpha', projects: [alpha] },
      { id: 'beta', projects: [beta] }
    ]
    const shared = [{ section: 'alpha', id: 'abc' }]
    const links = new Map([['abc', [own.id]]])
    expect(standaloneWallProjects(sections, shared, new Map(), () => true)).toEqual([alpha, beta])
    expect(standaloneWallProjects(sections, shared, links, () => true)).toEqual([beta])
    expect(
      standaloneWallProjects([{ id: 'team', projects: [a, peer] }], shared, links, () => true)
    ).toEqual([peer])
    expect(standaloneWallProjects(sections, [], links, () => false)).toEqual([alpha, beta])
    const workbenchProjectId = '4aad31dd-8a09-420d-892e-aa292b15aa30'
    expect(pairedProjectId({ ...privateCopy, kind: 'folder', workbenchProjectId })).toBeNull()
    expect(pairedProjectId({ ...sharedCopy, kind: 'folder', workbenchProjectId })).toBe(
      workbenchProjectId
    )
    expect(pairedProjectId({ ...sharedCopy, kind: 'git', workbenchProjectId })).toBeNull()
    expect(unregisteredRepoAction('codehub-dg-g.huawei.com/team/Web')).toMatchObject({
      href: 'https://codehub-g.huawei.com/team/Web',
      remoteUrl: 'https://codehub-dg-g.huawei.com/team/Web.git',
      hostIds: []
    })
    expect(unregisteredRepoAction('github.com/../app').remoteUrl).toBeNull()
    expect(unregisteredRepoAction('github.com/acme/app', true).hostIds).toEqual(['local'])
    expect(isWallRowVisible(repo({ ...own, connectionId: 'ssh1' }))).toBe(true)
    expect(buildWallProjects([privateCopy].filter(isWallRowVisible), [])).toEqual([])
  })

  it('qualifies native group ids by owner and excludes upstream-only forks from version readings', () => {
    const local = repo({
      id: 'a',
      path: '/a',
      displayName: 'A',
      projectGroupId: 'g',
      gitRemoteIdentity: appIdentity()
    })
    const remote = repo({
      id: 'a',
      path: '/remote/a',
      displayName: 'B',
      projectGroupId: 'g',
      executionHostId: 'runtime:e1'
    })
    const projects = buildWallProjects(
      [local, remote],
      [
        group({ id: 'g', name: 'Local' }),
        group({ id: 'g', name: 'Remote', executionHostId: 'runtime:e1' })
      ]
    )
    expect(projects.map((item) => item.key).sort()).toEqual([
      'group:local::g',
      'group:runtime:e1::g'
    ])
    const remoteA = { ...remote, id: 'other-a', gitRemoteIdentity: appIdentity() }
    const localB = { ...local, id: 'b', path: '/b', gitRemoteIdentity: undefined }
    const remoteD = { ...remote, id: 'd', path: '/remote/d' }
    const groups = [
      group({ id: 'g', name: 'Local' }),
      group({ id: 'g', name: 'Remote', executionHostId: 'runtime:e1' })
    ]
    const memberships = (rows: Repo[]) =>
      buildWallProjects(rows, groups).map((card) => [card.name, card.repoIds])
    expect(memberships([local, localB, remoteA, remoteD])).toEqual([
      ['Local', ['a', 'b', 'other-a']],
      ['Remote', ['d']]
    ])
    expect(memberships([remoteA, local, localB, remoteD])).toEqual([
      ['Local', ['b']],
      ['Remote', ['a', 'other-a', 'd']]
    ])
    const remoteGroup = buildWallProjects([remoteA, local, localB, remoteD], groups)[1]
    expect(remoteGroup.slots.map((slot) => slot.repo)).toEqual([remoteA, remoteD])
    expect(wallProjectTypeRows(remoteGroup)).toEqual([remoteA, remoteD])
    expect(wallProjectTypeRows(buildWallProjects([remoteA, local], [])[0])).toEqual([local])
    const sameGroupCopy = { ...local, id: 'a-copy', path: '/a-copy' }
    const copies = [local, sameGroupCopy, localB]
    const projection = projectHostSetupProjectionFromRepos(copies)
    const [localGroup] = buildWallProjects(
      copies,
      groups,
      null,
      projectSectionIndex({
        projects: projection.projects,
        projectHostSetups: projection.setups,
        groupingSettings: { mode: 'repository' }
      })
    )
    expect(localGroup.rows).toContain(sameGroupCopy)
    expect(localGroup.slots.map((slot) => slot.repo)).toEqual([local, localB])
    expect(wallProjectTypeRows(localGroup)).toEqual([local, localB])
    const upstream = { owner: 'acme', repo: 'app' }
    const fork = repo({
      id: 'fork',
      path: '/fork',
      displayName: 'Fork',
      upstream,
      gitRemoteIdentity: {
        ...appIdentity()!,
        canonicalKey: 'github.com/me/app',
        remoteUrl: 'https://github.com/me/app.git'
      }
    })
    const forkRows = [{ ...local, upstream }, fork]
    expect(buildWallProjects(forkRows, [])).toHaveLength(2)
    const { projects: catalog, setups } = projectHostSetupProjectionFromRepos(forkRows)
    const [merged] = buildWallProjects(
      forkRows,
      [],
      null,
      projectSectionIndex({
        projects: catalog,
        projectHostSetups: setups,
        groupingSettings: { mode: 'repository' }
      })
    )
    expect(merged.rows).toHaveLength(2)
    expect(wallProjectVersionRows(merged).map((row) => row.id)).toEqual(['a'])
  })
})
