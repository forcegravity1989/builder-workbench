import { getRepoExecutionHostId } from '../../../shared/execution-host/execution-host'
import type { Repo } from '../../../shared/repository/repo-types'
import type { WallProject } from './workbench-wall-projects'

// An unassigned checkout follows any visible manifest. A group registration
// can only be folded into a multi-repo card in that same group.
export function standaloneWallProjects(
  sections: readonly { id: string; projects: readonly WallProject[] }[],
  shared: readonly { section: string; id: string; anchor?: Repo }[],
  byProject: ReadonlyMap<string, readonly string[]>,
  matches: (name: string, anchor: Repo) => boolean
) {
  const all = new Set<string>()
  const bySection = new Map<string, Set<string>>()
  const include = (section: string, id: string, anchor?: Repo) => {
    const members = bySection.get(section) ?? new Set<string>()
    bySection.set(section, members)
    if (anchor) {
      members.add(anchor.id)
      all.add(anchor.id)
    }
    for (const member of byProject.get(id) ?? []) {
      members.add(member)
      all.add(member)
    }
  }
  for (const row of shared) {
    include(row.section, row.id, row.anchor)
  }
  for (const section of sections) {
    for (const project of section.projects) {
      const anchor = project.rows[0]
      if (
        !project.group &&
        anchor?.kind === 'folder' &&
        getRepoExecutionHostId(anchor) === 'local' &&
        matches(project.name, anchor)
      ) {
        include(section.id, `local:${anchor.id}`)
      }
    }
  }
  return sections.flatMap(({ id, projects }) => {
    const members = id === 'personal' || id === 'team' ? all : bySection.get(id)
    return projects.filter(
      (project) =>
        project.group ||
        project.rows.some((row) => getRepoExecutionHostId(row) !== 'local' || !members?.has(row.id))
    )
  })
}
