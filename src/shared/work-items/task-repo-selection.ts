import { getRepoExecutionHostId, LOCAL_EXECUTION_HOST_ID } from '../execution-host/execution-host'
import {
  GIT_REMOTE_PROJECT_ID_PREFIX,
  getProjectIdentityKey,
  hasProjectRemoteIdentity,
  isHostLocalProjectId,
  isProjectRemoteIdentityPending
} from '../project/host-setup/project-host-setup-projection'
import { isGitRepoKind } from '../repository/repo-kind'
import type { Repo } from '../repository/repo-types'

const GITHUB_PROJECT_ID_PREFIX = 'github:'

/** The repo fields task-source selection reads; desktop and phone both pass their repo rows. */
export type TaskRepo = Pick<Repo, 'id'> &
  Partial<
    Pick<
      Repo,
      | 'kind'
      | 'upstream'
      | 'repoIcon'
      | 'gitRemoteIdentity'
      | 'connectionId'
      | 'executionHostId'
      | 'addedAt'
      | 'displayName'
      | 'path'
    >
  >

export type TaskProjectPickerGroup<T extends TaskRepo = Repo> = {
  projectKey: string
  repo: T
  sources: T[]
}

// Keep unknown/offline identities eligible until probing proves no usable remote, so repos cannot vanish without explanation.
export function getTaskEligibleRepos<T extends TaskRepo>(repos: readonly T[]): T[] {
  return repos.filter(
    (repo) =>
      isGitRepoKind(repo) &&
      (hasProjectRemoteIdentity(repo) || isProjectRemoteIdentityPending(repo))
  )
}

export function getDefaultTaskRepoSelection(repos: readonly TaskRepo[]): Set<string> {
  const selectedByProject = new Map<string, TaskRepo>()
  for (const repo of repos) {
    const projectKey = getTaskRepoProjectKey(repo)
    const current = selectedByProject.get(projectKey)
    if (!current || compareDefaultTaskRepoCandidate(repo, current) < 0) {
      selectedByProject.set(projectKey, repo)
    }
  }
  return new Set([...selectedByProject.values()].map((repo) => repo.id))
}

export function getTaskProjectPickerGroups<T extends TaskRepo>(
  repos: readonly T[],
  preferredSelection: ReadonlySet<string> = new Set()
): TaskProjectPickerGroup<T>[] {
  const groupsByProject = new Map<string, TaskProjectPickerGroup<T>>()
  for (const repo of repos) {
    const projectKey = getTaskRepoProjectKey(repo)
    const current = groupsByProject.get(projectKey)
    if (!current) {
      groupsByProject.set(projectKey, { projectKey, repo, sources: [repo] })
      continue
    }
    current.sources.push(repo)
    if (compareTaskProjectPickerCandidate(repo, current.repo, preferredSelection) < 0) {
      current.repo = repo
    }
  }
  const rawGroups = [...groupsByProject.values()].map((group) => ({
    projectKey: group.projectKey,
    repo: group.repo,
    sources: [...group.sources].sort(compareDefaultTaskRepoCandidate)
  }))
  return collapseDuplicateTaskProjectGroups(rawGroups, preferredSelection)
}

/**
 * One physical project can surface under two keys: a provider identity (`github:owner/repo`)
 * and the canonical remote (`git:github.com/owner/repo`) name the same repo, and a remote-less
 * twin (a stopped host's catalog snapshot has no `gitRemoteIdentity`) falls back to `repo:<id>`.
 * Left alone the picker lists that project twice (#848). Merge such twins into one row while
 * keeping every repo selectable as a source.
 *
 * Display-only: this never changes `getTaskRepoProjectKey`/`getTaskEligibleRepos`, so which repos
 * a selection reads stays exactly what it was — only the duplicated row disappears.
 */
export function collapseDuplicateTaskProjectGroups<T extends TaskRepo>(
  groups: readonly TaskProjectPickerGroup<T>[],
  preferredSelection: ReadonlySet<string> = new Set()
): TaskProjectPickerGroup<T>[] {
  const kept: TaskProjectPickerGroup<T>[] = []
  const byFingerprint = new Map<string, TaskProjectPickerGroup<T>>()
  const hostLocal: TaskProjectPickerGroup<T>[] = []
  for (const group of groups) {
    const fingerprint = getCanonicalProjectFingerprint(group.projectKey)
    if (!fingerprint) {
      hostLocal.push(group)
      continue
    }
    const existing = byFingerprint.get(fingerprint)
    if (!existing) {
      const seed = { projectKey: group.projectKey, repo: group.repo, sources: [...group.sources] }
      byFingerprint.set(fingerprint, seed)
      kept.push(seed)
      continue
    }
    mergePickerGroup(existing, group, preferredSelection)
  }
  // A remote-less snapshot twin can only be recognised by name + folder; fold it into a resolved project of the same name.
  for (const group of hostLocal) {
    const target = kept.find(
      (candidate) =>
        samePickerProjectName(candidate.repo, group.repo) &&
        samePickerProjectPath(candidate.repo, group.repo)
    )
    if (target) {
      // Keep the resolved repo as the displayed row; the remote-less twin only joins as a source.
      target.sources.push(...group.sources)
      continue
    }
    kept.push({ projectKey: group.projectKey, repo: group.repo, sources: [...group.sources] })
  }
  for (const group of kept) {
    group.sources.sort(compareDefaultTaskRepoCandidate)
  }
  return kept
}

/** Canonical remote fingerprint for a project key; null for host-local (`repo:<id>`) keys, which carry no remote. */
export function getCanonicalProjectFingerprint(projectKey: string): string | null {
  if (isHostLocalProjectId(projectKey)) {
    return null
  }
  if (projectKey.startsWith(GITHUB_PROJECT_ID_PREFIX)) {
    const rest = projectKey.slice(GITHUB_PROJECT_ID_PREFIX.length).trim().toLowerCase()
    return rest ? `remote:${rest}` : null
  }
  if (projectKey.startsWith(GIT_REMOTE_PROJECT_ID_PREFIX)) {
    let rest = projectKey.slice(GIT_REMOTE_PROJECT_ID_PREFIX.length).trim().toLowerCase()
    // `github.com/owner/repo` canonicalKey names the same repo as `github:owner/repo`; drop the default host.
    if (rest.startsWith('github.com/')) {
      rest = rest.slice('github.com/'.length)
    }
    return rest ? `remote:${rest}` : null
  }
  return null
}

function mergePickerGroup<T extends TaskRepo>(
  target: TaskProjectPickerGroup<T>,
  incoming: TaskProjectPickerGroup<T>,
  preferredSelection: ReadonlySet<string>
): void {
  target.sources.push(...incoming.sources)
  if (compareTaskProjectPickerCandidate(incoming.repo, target.repo, preferredSelection) < 0) {
    target.repo = incoming.repo
  }
}

function normalizePickerText(value: string | undefined): string {
  return (value ?? '').trim().toLowerCase()
}

function pickerPathBasename(path: string | undefined): string {
  const segments = (path ?? '').split(/[\\/]+/).filter(Boolean)
  return segments.at(-1)?.toLowerCase() ?? ''
}

function samePickerProjectName(a: TaskRepo, b: TaskRepo): boolean {
  const name = normalizePickerText(a.displayName)
  return name.length > 0 && name === normalizePickerText(b.displayName)
}

function samePickerProjectPath(a: TaskRepo, b: TaskRepo): boolean {
  const base = pickerPathBasename(a.path)
  return base.length > 0 && base === pickerPathBasename(b.path)
}

export function normalizeTaskRepoSelection(
  repos: readonly TaskRepo[],
  selection: ReadonlySet<string>
): Set<string> {
  const selectedByProject = new Map<string, TaskRepo>()
  const selectedIds = new Set(selection)
  for (const repo of repos) {
    if (!selectedIds.has(repo.id)) {
      continue
    }
    const projectKey = getTaskRepoProjectKey(repo)
    const current = selectedByProject.get(projectKey)
    if (!current || compareDefaultTaskRepoCandidate(repo, current) < 0) {
      selectedByProject.set(projectKey, repo)
    }
  }
  if (selectedByProject.size === 0) {
    return getDefaultTaskRepoSelection(repos)
  }
  return new Set([...selectedByProject.values()].map((repo) => repo.id))
}

export function getTaskRepoProjectKey(repo: TaskRepo): string {
  return getProjectIdentityKey(repo)
}

function compareTaskProjectPickerCandidate(
  a: TaskRepo,
  b: TaskRepo,
  preferredSelection: ReadonlySet<string>
): number {
  const aPreferred = preferredSelection.has(a.id)
  const bPreferred = preferredSelection.has(b.id)
  if (aPreferred !== bPreferred) {
    return aPreferred ? -1 : 1
  }
  return compareDefaultTaskRepoCandidate(a, b)
}

function compareDefaultTaskRepoCandidate(a: TaskRepo, b: TaskRepo): number {
  // Prefer local checkout among host twins to avoid unexpected remote auth/network work on first load.
  const aLocal = getRepoExecutionHostId(a) === LOCAL_EXECUTION_HOST_ID
  const bLocal = getRepoExecutionHostId(b) === LOCAL_EXECUTION_HOST_ID
  if (aLocal !== bLocal) {
    return aLocal ? -1 : 1
  }
  return (a.addedAt ?? 0) - (b.addedAt ?? 0) || a.id.localeCompare(b.id)
}
