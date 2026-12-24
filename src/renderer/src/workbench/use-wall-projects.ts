import { useMemo } from 'react'
import { useAppStore } from '@/store'
import { getRepoExecutionHostId } from '../../../shared/execution-host/execution-host'
import { formatTeamDisplayName } from '../../../shared/team-name'
import {
  pairedProjectId,
  buildWallProjects,
  isWallRowVisible,
  wallProjectVisibility
} from './workbench-wall-projects'
import { matchTeamProjectSources, repoTeamSourceKey } from './team-project-sources'
import type { TeamDirectorySnapshot } from './use-team-directory-snapshots'

export type WallProjectFilters = { location: string; type: string }

export function useWallProjects(
  { location, type }: WallProjectFilters,
  teams: readonly TeamDirectorySnapshot[] | undefined
) {
  const repos = useAppStore((state) => state.repos)
  const groups = useAppStore((state) => state.projectGroups)
  const environments = useAppStore((state) => state.runtimeEnvironments)
  return useMemo(() => {
    if (!teams) {
      return []
    }
    const rows = repos.filter(
      (repo) =>
        isWallRowVisible(repo) &&
        !pairedProjectId(repo) &&
        (location === 'all' ||
          (getRepoExecutionHostId(repo) === 'local') === (location === 'local'))
    )
    const hosts = { environmentIds: new Set(environments.map((environment) => environment.id)) }
    const registered = new Set<string>()
    const sections = teams.map((team) => {
      const { binding } = team
      const matched = matchTeamProjectSources(team, rows)
      matched.forEach((source) => registered.add(source))
      const sources = rows.filter((repo) => matched.has(repoTeamSourceKey(repo)))
      const id = binding.groupId
      return {
        id,
        label: formatTeamDisplayName(binding),
        projects:
          type === 'personal'
            ? []
            : buildWallProjects(sources, groups, hosts).map((project) => ({
                ...project,
                key: `team:${id}:${project.key}`
              }))
      }
    })
    const remaining = buildWallProjects(
      rows.filter(
        (repo) =>
          (type === 'all' || (repo.projectVisibility ?? 'personal') === type) &&
          !registered.has(repoTeamSourceKey(repo))
      ),
      groups,
      hosts
    )
    for (const category of ['team', 'personal'] as const) {
      if (type === 'all' || type === category) {
        sections.push({
          id: category,
          label: category === 'team' ? '团队项目' : '个人项目',
          projects: remaining.filter((project) => wallProjectVisibility(project) === category)
        })
      }
    }
    return sections
  }, [repos, groups, environments, location, type, teams])
}
