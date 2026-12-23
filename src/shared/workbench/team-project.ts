import { versionRepoIdentity } from './version-repo-identity'
import { getRepoExecutionHostId } from '../execution-host/execution-host'
import type { Project, ProjectHostSetup } from '../project/project-types'
import type { Repo } from '../repository/repo-types'

const idPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/
export const projectPrefix = 'monica:project:'
export function sharedProjectId(key: string): string | null {
  if (!key.startsWith(projectPrefix)) {
    return null
  }
  const id = key.slice(projectPrefix.length)
  return idPattern.test(id) ? id : null
}

export type ProjectManifest = { schema_version: 1; name: string; repositories: string[] }
export type PublishedProject = {
  id: string
  revision: string | null
  canWrite: boolean
  associationKey: string
  publishedAt?: string
  validUntil: number
  name: string
  files?: Record<string, string>
}
export type ProjectServiceRequest =
  | { action: 'prepare' | 'activate'; id: string; anchorId: string; manifest: ProjectManifest }
  | { action: 'read'; id: string; revision?: string }

export function nativeProjectManifest(
  anchor: Repo,
  repos: readonly Repo[],
  projects: readonly Project[],
  setups: readonly ProjectHostSetup[]
): ProjectManifest | null {
  if (anchor.kind !== 'folder' || getRepoExecutionHostId(anchor) !== 'local') {
    return null
  }
  const setup = setups.find((item) => item.hostId === 'local' && item.repoId === anchor.id)
  const project = projects.find((item) => item.id === setup?.projectId)
  const members = project?.members?.filter((member) => member.kind === 'git')
  if (!members || members.length < 2 || !project) {
    return null
  }
  const keys = new Set<string>()
  for (const member of members) {
    if (member.sourceHostId && member.sourceHostId !== 'local') {
      return null
    }
    const registered = member.repoId
      ? repos.find((repo) => repo.id === member.repoId && getRepoExecutionHostId(repo) === 'local')
      : undefined
    const identity = member.repoId ? registered?.gitRemoteIdentity : member.gitRemoteIdentity
    const key = versionRepoIdentity({ gitRemoteIdentity: identity })
    if (!key) {
      return null
    }
    keys.add(key)
  }
  if (keys.size !== members.length) {
    return null
  }
  return { schema_version: 1, name: project.displayName, repositories: [...keys].sort() }
}
