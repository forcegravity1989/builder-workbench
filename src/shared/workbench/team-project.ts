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
  fileRevisions?: Record<string, { revision: string; publishedAt: string }>
  publishedAt?: string
  validUntil: number
  name: string
  files?: Record<string, string>
}
type ProjectWriteTarget = { id: string; anchorId: string; manifest: ProjectManifest }
export type ProjectServiceRequest =
  | (ProjectWriteTarget & { action: 'prepare' })
  | (ProjectWriteTarget & { action: 'activate' | 'update'; base: string | null })
  | (ProjectWriteTarget & { action: 'publish'; base: string; head: string; path: string })
  | { action: 'read'; id: string; revision?: string }

// Orca's normalized key omits ports. Keep a non-default endpoint distinct when matching shared projects.
export function projectRepositoryKey(repo: Pick<Repo, 'gitRemoteIdentity'>) {
  const identity = repo.gitRemoteIdentity
  const key = versionRepoIdentity(repo)
  const remote =
    identity?.remoteName === 'upstream'
      ? (identity.originUrl ?? identity.remoteUrl)
      : identity?.remoteUrl
  if (!key || !remote?.includes('://')) {
    return key
  }
  try {
    const { protocol, port } = new URL(remote)
    if (
      !port ||
      (protocol === 'ssh:' && port === '22') ||
      (protocol === 'git:' && port === '9418')
    ) {
      return key
    }
    const slash = key.indexOf('/')
    return slash > 0 ? `${key.slice(0, slash)}:${port}${key.slice(slash)}` : null
  } catch {
    return null
  }
}

// Look up every local checkout by the Git remote in the manifest. Recompute
// from Orca's inventory so adds, removals and changes of origin take effect.
export function projectExecutionRepos(
  project: { repositories: readonly string[] },
  repos: readonly Repo[]
): Repo[] {
  const identities = new Set(project.repositories)
  return repos.filter((repo) => {
    if (repo.kind === 'folder' || getRepoExecutionHostId(repo) !== 'local') {
      return false
    }
    const identity = projectRepositoryKey(repo)
    return !!identity && identities.has(identity)
  })
}

export function nativeProjectManifest(
  anchor: Repo,
  repos: readonly Repo[],
  projects: readonly Project[],
  setups: readonly ProjectHostSetup[],
  observeSource?: (path: string, key: string) => void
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
    const key = projectRepositoryKey({ gitRemoteIdentity: identity })
    const path = registered?.path ?? member.sourcePath
    if (!path || !key) {
      return null
    }
    observeSource?.(path, key)
    keys.add(key)
  }
  if (keys.size !== members.length) {
    return null
  }
  return { schema_version: 1, name: project.displayName, repositories: [...keys].sort() }
}
