import { getRepoExecutionHostId } from '../../../shared/execution-host/execution-host'
import type { Repo } from '../../../shared/repository/repo-types'
import {
  getRepoHostIdentity,
  getRepoHostIdentityForParts
} from '../../../shared/repository/repo-host-identity'
import {
  isHostLocalProjectId,
  projectHostSetupProjectionFromRepos
} from '../../../shared/project/host-setup/project-host-setup-projection'
import {
  buildProjectGroupingIndex,
  buildProjectSections,
  type ProjectGroupingIndex,
  type ProjectSectionModel
} from '../../../shared/sidebar-list/sections/project-section-grouping'
import { getLogicalRepoOrderRankById } from '../../../shared/sidebar-list/sections/project-section-order'
import { wallRemoteKey } from './project-remote-key'

// Orca indexes sections by repo ID. A wall can contain the same ID on two hosts.
export function projectSectionIndex(model: ProjectSectionModel) {
  return buildProjectGroupingIndex({
    groupingSettings: model.groupingSettings,
    projects: model.projects.map((project) => ({ ...project, id: wallRemoteKey(project.id) })),
    projectHostSetups: model.projectHostSetups
      .filter((setup) => !isHostLocalProjectId(setup.projectId))
      .map((setup) => ({
        ...setup,
        repoId: getRepoHostIdentityForParts(setup.repoId, setup.hostId),
        projectId: wallRemoteKey(setup.projectId)
      }))
  })
}

export function projectSections(rows: readonly Repo[], index?: ProjectGroupingIndex | null) {
  if (index === undefined) {
    const { projects, setups } = projectHostSetupProjectionFromRepos(rows)
    index = projectSectionIndex({ projects, projectHostSetups: setups })
  }
  const repoMap = new Map(
    rows.map((row) => {
      const id: string = getRepoHostIdentity(row)
      return [id, { id, displayName: row.displayName, path: row.path, row }] as const
    })
  )
  const sections = buildProjectSections({
    // Include registrations before their first workspace has been created or scanned.
    items: [],
    repoIdOf: (item: never) => item,
    repoMap,
    projectIndex: index,
    placeholderRepoIds: repoMap.keys(),
    repoOrder: getLogicalRepoOrderRankById([...repoMap.keys()]),
    projectOrderBy: 'manual'
  })
  return sections.map(([key, section]) => {
    const anchor = section.repo!.row
    return {
      key: key.startsWith('repo:')
        ? `row:${getRepoExecutionHostId(anchor)}::${anchor.id}`
        : `id:${key.slice('project:'.length)}`,
      anchor,
      rows: [...section.repoIds].map((id) => repoMap.get(id)!.row)
    }
  })
}
