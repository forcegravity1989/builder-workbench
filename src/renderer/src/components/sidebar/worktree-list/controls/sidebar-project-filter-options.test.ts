import { projectHostSetupProjectionFromRepos } from '../../../../../../shared/project/host-setup/project-host-setup-projection'
import { projectSectionIndex } from '../../../../workbench/project-sections'
import { describe, expect, it } from 'vitest'
import { repoTeamSourceKey } from '../../../../workbench/team-project-sources'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../../shared/execution-host/execution-host'
import { setProjectsHiddenHosts } from '../../../../../../shared/project/catalog/hidden-projects'
import type { Repo } from '../../../../../../shared/repository/repo-types'
import {
  buildSidebarProjectFilterOptions,
  isProjectFilterOptionSelected,
  removeProjectFilterOption,
  selectProjectFilterOption,
  toggleProjectFilterOption
} from './sidebar-project-filter-options'

function makeRepo(overrides: Partial<Repo> & { id: string }): Repo {
  return {
    path: `/repos/${overrides.id}`,
    displayName: overrides.id,
    badgeColor: '#3b82f6',
    addedAt: 1,
    ...overrides
  }
}

describe('buildSidebarProjectFilterOptions', () => {
  it('excludes remote personal repos and unpaired runtime hosts while keeping local and team remote repos', () => {
    const localPersonal = makeRepo({
      id: 'local-1',
      displayName: 'Local Personal',
      executionHostId: 'local',
      projectVisibility: 'personal'
    })
    const remoteTeam = makeRepo({
      id: 'remote-team',
      displayName: 'Shared Team',
      executionHostId: 'runtime:env-1',
      projectVisibility: 'team'
    })
    const remotePersonal = makeRepo({
      id: 'remote-personal',
      displayName: 'Remote Private',
      executionHostId: 'runtime:env-1',
      projectVisibility: 'personal'
    })
    const remoteUnset = makeRepo({
      id: 'remote-unset',
      displayName: 'Remote Unset',
      executionHostId: 'runtime:env-1'
    })
    const staleHostTeam = makeRepo({
      id: 'stale-team',
      displayName: 'Stale Host Team',
      executionHostId: 'runtime:env-deleted',
      projectVisibility: 'team'
    })

    const options = buildSidebarProjectFilterOptions({
      repos: [localPersonal, remoteTeam, remotePersonal, remoteUnset, staleHostTeam],
      visibleHostIdSet: null,
      defaultHostId: LOCAL_EXECUTION_HOST_ID,
      environmentIds: new Set(['env-1'])
    })

    expect(options.map((option) => option.displayName)).toEqual(['Local Personal', 'Shared Team'])

    // Activity can include manually hidden projects, never the host behind a shared agent.
    setProjectsHiddenHosts(new Set(['runtime:env-1']))
    try {
      const activity = buildSidebarProjectFilterOptions({
        repos: [{ ...localPersonal, hiddenAt: 1 }, remoteTeam],
        includeHidden: true,
        visibleHostIdSet: null,
        defaultHostId: LOCAL_EXECUTION_HOST_ID
      })
      expect(activity.map((option) => option.displayName)).toEqual(['Local Personal'])
    } finally {
      setProjectsHiddenHosts(new Set())
    }
  })

  it('links project options with visibleWorkspaceHostIds', () => {
    const localRepo = makeRepo({
      id: 'local-1',
      displayName: 'Local Only',
      executionHostId: 'local'
    })
    const remoteRepo = makeRepo({
      id: 'remote-1',
      displayName: 'Remote Only',
      executionHostId: 'runtime:env-1',
      projectVisibility: 'team'
    })

    const localOnly = buildSidebarProjectFilterOptions({
      repos: [localRepo, remoteRepo],
      visibleHostIdSet: new Set(['local']),
      defaultHostId: LOCAL_EXECUTION_HOST_ID
    })
    expect(localOnly.map((option) => option.displayName)).toEqual(['Local Only'])

    const remoteOnly = buildSidebarProjectFilterOptions({
      repos: [localRepo, remoteRepo],
      visibleHostIdSet: new Set(['runtime:env-1']),
      defaultHostId: LOCAL_EXECUTION_HOST_ID
    })
    expect(remoteOnly.map((option) => option.displayName)).toEqual(['Remote Only'])
  })

  it('merges by project, never by name, and respects separate checkout settings', () => {
    const remoteFirst = makeRepo({
      id: 'remote-bw',
      displayName: 'builder-workbench',
      executionHostId: 'runtime:env-1',
      projectVisibility: 'team',
      gitRemoteIdentity: {
        remoteName: 'origin',
        canonicalKey: 'github.com/forcegravity1989/builder-workbench',
        remoteUrl: 'https://github.com/forcegravity1989/builder-workbench.git'
      }
    })
    const localCopy = makeRepo({
      id: 'local-bw',
      displayName: 'builder-workbench',
      executionHostId: 'local',
      projectVisibility: 'team',
      gitRemoteIdentity: {
        remoteName: 'origin',
        canonicalKey: 'github.com/forcegravity1989/builder-workbench',
        remoteUrl: 'https://github.com/forcegravity1989/builder-workbench.git'
      }
    })
    const remoteNameOnly = makeRepo({
      id: 'remote-bw-2',
      displayName: 'Builder-Workbench',
      executionHostId: 'runtime:env-2',
      projectVisibility: 'team'
    })

    const options = buildSidebarProjectFilterOptions({
      repos: [remoteFirst, localCopy, remoteNameOnly],
      visibleHostIdSet: null,
      defaultHostId: LOCAL_EXECUTION_HOST_ID
    })

    expect(options).toHaveLength(2)
    expect(options[0].repo.id).toBe('local-bw')
    expect(options[0].repoIds).toEqual(['remote-bw', 'local-bw'])
    expect(options[1].repoIds).toEqual(['remote-bw-2'])
    const renamed = buildSidebarProjectFilterOptions({
      repos: (['local', 'runtime:env-2'] as const).flatMap((executionHostId) =>
        ['a', 'b'].map((name) =>
          makeRepo({
            id: `${executionHostId}-${name}`,
            path: `/repo/${name}`,
            executionHostId,
            projectVisibility: 'team',
            displayName: 'App'
          })
        )
      ),
      hostLabel: (host) => (host === LOCAL_EXECUTION_HOST_ID ? 'Local' : 'Paired'),
      visibleHostIdSet: null,
      defaultHostId: 'local'
    })
    expect(new Set(renamed.map((option) => option.displayName)).size).toBe(4)
    const repos = [remoteFirst, localCopy]
    const { projects, setups } = projectHostSetupProjectionFromRepos(repos)
    const index = projectSectionIndex({
      projects,
      projectHostSetups: setups,
      groupingSettings: { mode: 'separate' }
    })
    expect(
      buildSidebarProjectFilterOptions({
        repos,
        index,
        visibleHostIdSet: null,
        defaultHostId: 'local'
      }).map((option) => option.repoIds)
    ).toEqual([['remote-bw'], ['local-bw']])
  })

  it('selects, matches, and removes all cross-host repoIds together even under narrow host scope', () => {
    const localCopy = makeRepo({
      id: 'local-bw',
      displayName: 'builder-workbench',
      executionHostId: 'local',
      projectVisibility: 'team'
    })
    const remoteCopy = makeRepo({
      id: 'remote-bw',
      displayName: 'builder-workbench',
      executionHostId: 'runtime:env-1',
      projectVisibility: 'team'
    })

    const gitRemoteIdentity = {
      remoteName: 'origin',
      canonicalKey: 'github.com/acme/app',
      remoteUrl: 'https://github.com/acme/app.git'
    }
    const [option] = buildSidebarProjectFilterOptions({
      repos: [
        { ...localCopy, gitRemoteIdentity },
        { ...remoteCopy, gitRemoteIdentity }
      ],
      visibleHostIdSet: new Set(['local']),
      defaultHostId: LOCAL_EXECUTION_HOST_ID
    })

    // Clicking the wall card sets both repoIds.
    const fromWallCard = ['local-bw', 'remote-bw']
    expect(isProjectFilterOptionSelected(option, new Set(fromWallCard))).toBe(true)

    // Removing the single pill clears both local and remote repoIds so no stale remote id remains.
    expect(removeProjectFilterOption(fromWallCard, option)).toEqual([])

    // Selecting adds both repoIds; toggling removes both.
    const selected = selectProjectFilterOption([], option)
    expect(selected).toEqual(['local-bw', 'remote-bw'])
    expect(toggleProjectFilterOption(selected, option)).toEqual([])

    const teamScope = {
      repos: [
        { ...localCopy, gitRemoteIdentity },
        { ...remoteCopy, gitRemoteIdentity }
      ],
      teamSources: new Set([repoTeamSourceKey(localCopy)]),
      visibleHostIdSet: null,
      defaultHostId: 'local' as const
    }
    const [inTeam] = buildSidebarProjectFilterOptions(teamScope)
    expect(selectProjectFilterOption([], inTeam)).toEqual(['local-bw'])
    expect(isProjectFilterOptionSelected(inTeam, new Set(['remote-bw']))).toBe(false)
    expect(removeProjectFilterOption([...selected, 'other'], inTeam)).toEqual(['other'])
    const { projects, setups } = projectHostSetupProjectionFromRepos(teamScope.repos)
    const [separate] = buildSidebarProjectFilterOptions({
      ...teamScope,
      index: projectSectionIndex({
        projects,
        projectHostSetups: setups,
        groupingSettings: { mode: 'separate' }
      })
    })
    expect(removeProjectFilterOption(selected, separate)).toEqual(['remote-bw'])
  })
})
