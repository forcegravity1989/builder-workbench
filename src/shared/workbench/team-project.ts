import { normalizeRuntimePathForComparison } from '../file-access/cross-platform-path'
import { projectMaterialRepoId } from './project-material'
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
  | (Omit<ProjectWriteTarget, 'id'> & {
      action: 'publish'
      id?: string
      head: string
      path: string
    })
  | { action: 'read'; id: string; revision?: string }

export function githubProjectKey(key: string) {
  return /^github\.com\//i.test(key) ? key.toLowerCase() : key
}

export function projectRemoteKey(key: string) {
  const remote = key.replace(/^([^/]+):\d+\//, '$1/')
  return githubProjectKey(remote)
}

export function projectRepositoryKey(repo: Parameters<typeof versionRepoIdentity>[0]) {
  const key = versionRepoIdentity(repo)
  return key && projectRemoteKey(key)
}

// An existing folder keeps its materials if Orca removes the second checkout.
export function hasProjectMaterials(anchor: Repo, repos: readonly Repo[]) {
  const id = projectMaterialRepoId(anchor.id)
  return (
    !!anchor.workbenchProjectId ||
    repos.some((repo) => repo.id === id && getRepoExecutionHostId(repo) === 'local')
  )
}

// Local snapshots saved by earlier builds can outlive a server upgrade.
// Keep path spelling intact for CodeHub, and reject ambiguous old manifests.
export function normalizeProjectRepositories(keys: string[]): string[] {
  const repositories = keys.map(projectRemoteKey)
  if (new Set(repositories.map((key) => key.toLowerCase())).size !== repositories.length) {
    throw new Error('清单中有重复的仓库标识，请核对仓库地址。')
  }
  return repositories
}

// Look up every local checkout by the Git remote in the manifest. Recompute
// from Orca's inventory so adds, removals and changes of origin take effect.
export function projectExecutionRepos(
  project: { repositories: readonly string[] },
  repos: readonly Repo[]
): Repo[] {
  const identities = new Set(project.repositories.map(projectRemoteKey))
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
  if (!members?.length || !project) {
    return null
  }
  const keys = new Set<string>()
  const paths = new Map<string, string>()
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
    // Older folder scans could add the same checkout with a different path spelling.
    // Ignore only exact checkout duplicates. Conflicting origins or clones remain ambiguous.
    const normalized = normalizeRuntimePathForComparison(path)
    if (paths.get(normalized) === key) {
      continue
    }
    if (paths.has(normalized) || keys.has(key)) {
      return null
    }
    paths.set(normalized, key)
    observeSource?.(path, key)
    keys.add(key)
  }
  if (keys.size < 2 && !hasProjectMaterials(anchor, repos)) {
    return null
  }
  return { schema_version: 1, name: project.displayName, repositories: [...keys].sort() }
}
