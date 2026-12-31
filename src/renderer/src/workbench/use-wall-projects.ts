import { useMemo } from 'react'
import { useAppStore } from '@/store'
import { getRepoExecutionHostId } from '../../../shared/execution-host/execution-host'
import { formatTeamDisplayName } from '../../../shared/team-name'
import {
  pairedProjectId,
  buildWallProjects,
  isWallRowHostCurrent,
  isWallRowVisible,
  wallProjectVisibility
} from './workbench-wall-projects'
import { getRepoHostIdentity } from '../../../shared/repository/repo-host-identity'
import type { Repo } from '../../../shared/repository/repo-types'
import { useProjectSectionIndex } from './use-project-section-index'
import { matchTeamProjectSources, repoTeamSourceKey } from './team-project-sources'
import type { TeamDirectorySnapshot } from './use-team-directory-snapshots'

export type WallProjectFilters = { location: string; type: string }

export function useWallProjects(
  { location, type }: WallProjectFilters,
  teams: readonly TeamDirectorySnapshot[] | undefined
) {
  const repos = useAppStore((state) => state.repos)
  const index = useProjectSectionIndex()
  const groups = useAppStore((state) => state.projectGroups)
  const environments = useAppStore((state) => state.runtimeEnvironments)
  return useMemo(() => {
    if (!teams) {
      return []
    }
    const hosts = { environmentIds: new Set(environments.map((environment) => environment.id)) }
    const visible = repos.filter(
      (repo) =>
        isWallRowVisible(repo) && !pairedProjectId(repo) && isWallRowHostCurrent(repo, hosts)
    )
    // 先确定群归属，再筛主机，避免隐藏登记主机时同仓副本退回「团队项目」。
    const teamRows = visible.filter((repo) => repo.projectVisibility === 'team')
    const identity = (row: Repo) =>
      index?.setupByRepoId.get(getRepoHostIdentity(row))?.projectId ?? getRepoHostIdentity(row)
    const registered = new Set<string>()
    const memberships = teams.map((team) => {
      const matched = matchTeamProjectSources(team, teamRows)
      matched.forEach((source) => registered.add(source))
      const identities = new Set(
        teamRows.filter((repo) => matched.has(repoTeamSourceKey(repo))).map(identity)
      )
      return { binding: team.binding, matched, identities }
    })
    const rows = visible.filter(
      (repo) =>
        location === 'all' || (getRepoExecutionHostId(repo) === 'local') === (location === 'local')
    )
    // 固定明确登记的来源，避免多群时由遍历顺序决定未登记副本归到哪一群。
    const assigned = new Set(registered)
    const sections = memberships.map(({ binding, matched, identities }) => {
      const sources = rows.filter((repo) => {
        const key = repoTeamSourceKey(repo)
        if (registered.has(key)) {
          return matched.has(key)
        }
        if (repo.projectVisibility !== 'team' || !identities.has(identity(repo))) {
          return false
        }
        assigned.add(key)
        return true
      })
      const id = binding.groupId
      return {
        id,
        label: formatTeamDisplayName(binding),
        projects:
          type === 'personal'
            ? []
            : buildWallProjects(sources, groups, hosts, index, (row) =>
                matched.has(repoTeamSourceKey(row))
              ).map((project) => ({
                ...project,
                key: `team:${id}:${project.key}`
              }))
      }
    })
    const remaining = buildWallProjects(
      rows.filter(
        (repo) =>
          (type === 'all' || (repo.projectVisibility ?? 'personal') === type) &&
          !assigned.has(repoTeamSourceKey(repo))
      ),
      groups,
      hosts,
      index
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
  }, [repos, groups, environments, location, type, teams, index])
}
