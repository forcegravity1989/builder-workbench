import { createHash, randomUUID } from 'node:crypto'
import { lstat, mkdir, mkdtemp, realpath, rename, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { getRepoExecutionHostId } from '../../../shared/execution-host/execution-host'
import { DEFAULT_REPO_BADGE_COLOR } from '../../../shared/repository/appearance/repo-badge-color'
import type { Repo } from '../../../shared/repository/repo-types'
import { projectMaterialRepoId } from '../../../shared/workbench/project-material'
import { gitExecFileAsync } from '../../git/command-runner/git-exec-file'
import { hasRelocatingGitEnv } from '../../git/source-control/resolve-git-dir'
import type { Store } from '../../persistence/loading-store/store'
import { isMissingFile } from '../version-document-path'
import { isMaterialPath } from './project-material-files'

const commitPattern = /^[a-f0-9]{40}$/
const conflict = () => new Error('资料主干已变化或存在本机修改，请核对后重试。')

export async function git(cwd: string, args: string[], stdin?: string, index?: string) {
  if (hasRelocatingGitEnv()) {
    throw new Error('Git 环境指定了其他仓库，请清除后重试。')
  }
  // The profile is always on the desktop host, independent of the user's execution environment.
  const { stdout } = await gitExecFileAsync(
    [
      '-c',
      'user.name=Monica',
      '-c',
      'user.email=monica@localhost',
      '-c',
      'commit.gpgSign=false',
      ...args
    ],
    {
      cwd,
      hostGit: true,
      maxBuffer: 18 * 1024 * 1024,
      timeout: 30000,
      stdin,
      ...(index ? { env: { ...process.env, GIT_INDEX_FILE: index } } : {})
    }
  )
  return stdout
}

async function directory(path: string) {
  const info = await lstat(path).catch((error: unknown) => {
    if (isMissingFile(error)) {
      return null
    }
    throw error
  })
  if (info && (info.isSymbolicLink() || !info.isDirectory())) {
    throw new Error('项目资料目录已被替换，请核对。')
  }
  return Boolean(info)
}

async function initialize(root: string, path: string, key: string) {
  const temp = await mkdtemp(join(root, 'prepare-'))
  try {
    await git(temp, ['init', '--initial-branch=main', '--object-format=sha1'])
    await git(temp, ['config', '--local', 'core.autocrlf', 'false'])
    await git(temp, ['config', '--local', 'monica.materialKey', key])
    await git(temp, ['commit', '--allow-empty', '-m', '初始化项目资料'])
    await rename(temp, path)
  } catch (error) {
    await rm(temp, { recursive: true, force: true })
    throw error
  }
}

export async function materialRepository(
  store: Store,
  anchor: Pick<Repo, 'id' | 'displayName'>,
  profileDirectory: string,
  peek: boolean,
  check: () => void
): Promise<Repo | null> {
  const id = projectMaterialRepoId(anchor.id)
  const key = createHash('sha256').update(id).digest('hex')
  const root = join(profileDirectory, 'project-materials')
  // Orca adds the repository basename below the worktree root on Windows.
  // Keep the complete identity check in .git/config, not in both path components.
  const path = join(root, key.slice(0, 20))
  const existing = store.getRepos().find((repo) => repo.id === id || resolve(repo.path) === path)
  if (
    existing &&
    (existing.id !== id ||
      existing.kind === 'folder' ||
      getRepoExecutionHostId(existing) !== 'local' ||
      resolve(existing.path) !== path)
  ) {
    throw new Error('项目资料仓登记不一致，请核对本机项目。')
  }
  if (!(await directory(root))) {
    if (peek) {
      return null
    }
    await mkdir(root, { recursive: true, mode: 0o700 })
  }
  if (!(await directory(path))) {
    if (existing) {
      throw new Error('已登记的资料仓目录不存在，请先恢复资料。')
    }
    if (peek) {
      return null
    }
    await initialize(root, path, key)
  }
  if (
    !(await directory(join(path, '.git'))) ||
    (await git(path, ['config', '--local', '--get', 'monica.materialKey'])).trim() !== key ||
    (await git(path, ['remote'])).trim() ||
    (await realpath((await git(path, ['rev-parse', '--show-toplevel'])).trim())) !==
      (await realpath(path))
  ) {
    throw new Error('无法核实本机资料仓，或已配置其他远端，请检查本机目录。')
  }
  check()
  if (existing) {
    return existing
  }
  const repo: Repo = {
    id,
    path,
    kind: 'git',
    displayName: `${anchor.displayName} · 项目资料`,
    badgeColor: DEFAULT_REPO_BADGE_COLOR,
    addedAt: Date.now(),
    hiddenAt: Date.now(),
    projectVisibility: 'personal',
    worktreeBaseRef: 'main',
    worktreeBasePath: join(root, 'trees'),
    externalWorktreeVisibilityLegacy: false
  }
  if (!peek) {
    store.addRepo(repo)
  }
  return repo
}

export async function mainHead(repo: Repo) {
  const head = (await git(repo.path, ['rev-parse', '--verify', 'refs/heads/main'])).trim()
  if (!commitPattern.test(head)) {
    throw conflict()
  }
  return head
}

export async function readMain(repo: Repo, revision?: string) {
  const run = (args: string[]) => git(repo.path, args)
  const head = await mainHead(repo)
  if (revision) {
    if (!commitPattern.test(revision)) {
      throw conflict()
    }
    const cached = await run([
      'rev-parse',
      '--verify',
      '--quiet',
      `refs/monica/history/${revision}`
    ]).catch(() => '')
    if (cached.trim()) {
      return readTree(repo, cached.trim(), revision)
    }
    await run(['merge-base', '--is-ancestor', revision, head])
  }
  return readTree(repo, revision ?? head, revision ?? head)
}
async function readTree(repo: Repo, commit: string, identity: string) {
  const run = (args: string[]) => git(repo.path, args)
  const listing = await run(['ls-tree', '-r', '-z', '--long', commit, '--', '.bw'])
  const files: Record<string, string> = {}
  let bytes = 0
  const entries: { oid: string; path: string }[] = []
  for (const line of listing.split('\0')) {
    const [meta, path] = line.split('\t')
    if (!path || (!isMaterialPath(path) && path !== '.bw/repositories.json')) {
      continue
    }
    const [mode, kind, oid, size] = meta.trim().split(/\s+/)
    bytes += Number(size)
    if (
      mode !== '100644' ||
      kind !== 'blob' ||
      !commitPattern.test(oid) ||
      !Number.isSafeInteger(bytes) ||
      bytes > 16 * 1024 * 1024
    ) {
      throw new Error('项目资料类型或大小异常。')
    }
    entries.push({ oid, path })
  }
  if (entries.length) {
    const payload = Buffer.from(
      await git(repo.path, ['cat-file', '--batch'], entries.map(({ oid }) => `${oid}\n`).join(''))
    )
    let offset = 0
    for (const { path, oid } of entries) {
      const end = payload.indexOf(10, offset)
      const [actual, kind, size] = payload.toString('utf8', offset, end).split(' ')
      const next = end + 1 + Number(size)
      if (end === -1 || actual !== oid || kind !== 'blob' || payload[next] !== 10) {
        throw new Error('无法完整读取项目资料。')
      }
      files[path] = payload.toString('utf8', end + 1, next)
      offset = next + 1
    }
  }
  return { repo, head: identity, files }
}

// A workflow branch can be behind main, or contain work of its own. Only advance a clean ancestor.
export async function canFastForwardDraft(root: string, head: string) {
  const current = (await git(root, ['rev-parse', 'HEAD'])).trim()
  return (
    !(await git(root, ['status', '--porcelain', '--untracked-files=normal'])).trim() &&
    (current === head || (await git(root, ['merge-base', current, head])).trim() === current)
  )
}

export async function fastForwardCleanDraft(root: string, head: string) {
  if (!(await canFastForwardDraft(root, head))) {
    return false
  }
  if ((await git(root, ['rev-parse', 'HEAD'])).trim() !== head) {
    await git(root, ['merge', '--ff-only', '--no-overwrite-ignore', head])
  }
  return (
    (await git(root, ['rev-parse', 'HEAD'])).trim() === head &&
    !(await git(root, ['status', '--porcelain', '--untracked-files=normal'])).trim()
  )
}

// Build a commit from the expected tree and selected bytes only. Never stage the user's checkout.
export async function archiveMain(
  repo: Repo,
  head: string,
  updates: Record<string, string>,
  message: string,
  check: () => Promise<void>
) {
  const commit = await materialCommit(repo, head, updates, message)
  // Read and validate the entire candidate while main still points to the last usable version.
  const result = await readTree(repo, commit, commit)
  await check()
  if (
    Object.entries(updates).some(([path, raw]) => result.files[path] !== raw) ||
    (await git(repo.path, ['status', '--porcelain', '--untracked-files=no'])).trim() ||
    (await git(repo.path, ['symbolic-ref', 'HEAD'])).trim() !== 'refs/heads/main' ||
    (await git(repo.path, ['rev-parse', 'HEAD'])).trim() !== head
  ) {
    throw conflict()
  }
  await git(repo.path, ['merge', '--ff-only', '--no-overwrite-ignore', commit])
  if ((await mainHead(repo)) !== commit) {
    throw conflict()
  }
  return result
}
export async function materialCommit(
  repo: Repo,
  head: string | null,
  updates: Record<string, string>,
  message: string
) {
  const index = join(repo.path, '.git', `material-${randomUUID()}.index`)
  const run = (args: string[], input?: string) => git(repo.path, args, input, index)
  let commit: string
  try {
    await run(['read-tree', head ?? '--empty'])
    for (const [path, raw] of Object.entries(updates)) {
      const blob = (await run(['hash-object', '-w', '--stdin'], raw)).trim()
      await run(['update-index', '--add', '--cacheinfo', '100644', blob, path])
    }
    const tree = (await run(['write-tree'])).trim()
    commit = (await run(['commit-tree', tree, ...(head ? ['-p', head] : []), '-m', message])).trim()
    if (!commitPattern.test(commit)) {
      throw conflict()
    }
  } finally {
    await rm(index, { force: true })
  }
  return commit
}
