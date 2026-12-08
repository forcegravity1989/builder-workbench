import { createHash } from 'node:crypto'
import { constants, createReadStream, type Stats } from 'node:fs'
import {
  access,
  cp,
  lstat,
  mkdir,
  readFile,
  readdir,
  readlink,
  realpath,
  rm,
  writeFile
} from 'node:fs/promises'
import { dirname, isAbsolute, join, posix, relative, resolve, sep, win32 } from 'node:path'
import { create, extract, type ReadEntry } from 'tar'
import { gitExecFileAsync } from '../git/command-runner/git-exec-file'

import { isWslUncPath, toLinuxPath } from '../../shared/file-access/wsl-paths'
import type { AgentSessionContinuationSource } from '../../shared/agent-session/conversation-context/agent-session-continuation'

const archiveFiles = ['manifest.json', 'commits.bundle', 'index.patch', 'files.tar']
const archiveFileNames = new Set([...archiveFiles, 'conversation.txt'])
const gitPath = (cwd: string, path: string): string =>
  isWslUncPath(cwd) ? toLinuxPath(path) : path
const gitMetadata = (name: string): boolean =>
  name.split(/[\\/]/).some((component) => component.toLowerCase().replace(/[ .]+$/, '') === '.git')

type CopyManifest = {
  version: 1
  head: string
  name: string
  repository: string
  conversation?: AgentSessionContinuationSource
}

async function readHead(cwd: string, signal?: AbortSignal): Promise<string> {
  const { stdout } = await gitExecFileAsync(['rev-parse', '--verify', 'HEAD'], { cwd, signal })
  return stdout.trim()
}

export async function exportWorktreeCopy({
  root,
  scratch,
  name,
  repository,
  conversation,
  signal
}: {
  root: string
  scratch: string
  name: string
  repository: string
  conversation?: AgentSessionContinuationSource
  signal?: AbortSignal
}): Promise<string> {
  const head = await readHead(root, signal)
  const patch = join(scratch, 'index.patch')
  const indexBefore = await writeIndexPatch(root, patch, signal)
  await gitExecFileAsync(
    ['bundle', 'create', gitPath(root, join(scratch, 'commits.bundle')), 'HEAD'],
    {
      cwd: root,
      signal
    }
  )
  await create(
    {
      cwd: root,
      file: join(scratch, 'files.tar'),
      follow: false,
      strict: true,
      filter: (path) => !gitMetadata(path)
    },
    ['.']
  )
  signal?.throwIfAborted()
  const indexAfter = await writeIndexPatch(root, join(scratch, 'index.after.patch'), signal)
  if ((await readHead(root, signal)) !== head || indexBefore !== indexAfter) {
    throw new Error('复制期间来源提交或暂存区发生变化，请重试。')
  }
  const manifest: CopyManifest = { version: 1, head, name, repository, conversation }
  await writeFile(join(scratch, 'manifest.json'), JSON.stringify(manifest))
  const archive = join(scratch, 'worktree.tar')
  await create(
    { cwd: scratch, file: archive, strict: true },
    conversation?.transcriptPath ? [...archiveFiles, 'conversation.txt'] : archiveFiles
  )
  signal?.throwIfAborted()
  return archive
}

async function writeIndexPatch(cwd: string, file: string, signal?: AbortSignal): Promise<string> {
  await gitExecFileAsync(
    [
      'diff',
      '--cached',
      '--binary',
      '--full-index',
      '--no-ext-diff',
      '--no-textconv',
      `--output=${gitPath(cwd, file)}`,
      'HEAD',
      '--'
    ],
    { cwd, signal }
  )
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file, { signal })) {
    hash.update(chunk)
  }
  return hash.digest('hex')
}

export async function stageWorktreeCopy(archive: string, scratch: string): Promise<CopyManifest> {
  const parts = join(scratch, 'parts')
  await mkdir(parts)
  await extract({
    cwd: parts,
    file: archive,
    strict: true,
    filter: (name, entry) => archiveFileNames.has(name) && 'type' in entry && entry.type === 'File'
  })
  const manifest: unknown = JSON.parse(await readFile(join(parts, 'manifest.json'), 'utf8'))
  if (!validManifest(manifest)) {
    throw new Error('无法读取工作树副本。')
  }
  const files = join(scratch, 'files')
  await mkdir(files)
  const links = new Set<string>()
  let linkError: Error | undefined
  await extract({
    cwd: files,
    file: join(parts, 'files.tar'),
    strict: true,
    filter: (name, entry) => {
      if (gitMetadata(name)) {
        return false
      }
      linkError ??= invalidWorktreeLink(name, entry)
      if (linkError) {
        return false
      }
      if ('type' in entry && entry.type === 'SymbolicLink') {
        links.add(name)
      }
      return true
    }
  })
  if (linkError) {
    throw linkError
  }
  await verifyExtractedLinks(files, links)
  await access(join(parts, 'index.patch'), constants.R_OK)
  return manifest
}

function invalidWorktreeLink(name: string, entry: Stats | ReadEntry): Error | undefined {
  if ('type' in entry && (entry.type === 'SymbolicLink' || entry.type === 'Link')) {
    const link = 'linkpath' in entry ? entry.linkpath : null
    if (typeof link !== 'string' || win32.isAbsolute(link) || /^[a-z]:/i.test(link)) {
      return new Error('工作树含有指向外部的链接，无法复制。')
    }
    const base = entry.type === 'SymbolicLink' ? posix.dirname(name) : '.'
    const resolved = posix.normalize(posix.join(base, link.replaceAll('\\', '/')))
    if (resolved === '..' || resolved.startsWith('../') || gitMetadata(resolved)) {
      return new Error('工作树含有指向外部或 Git 元数据的链接，无法复制。')
    }
  }
  return undefined
}

async function verifyExtractedLinks(directory: string, links: Set<string>): Promise<void> {
  const root = await realpath(directory)
  for (const name of links) {
    const path = join(directory, name)
    let actual: string
    try {
      actual = await realpath(path)
    } catch (error) {
      if (!error || typeof error !== 'object' || !('code' in error) || error.code !== 'ENOENT') {
        throw error
      }
      const link = await readlink(path)
      if (link.split(/[\\/]/).includes('..')) {
        throw new Error('无法确认工作树中失效链接的目标范围。')
      }
      actual = resolve(await realpath(dirname(path)), link)
    }
    const rel = relative(root, actual)
    if (isAbsolute(rel) || rel === '..' || rel.startsWith(`..${sep}`) || gitMetadata(rel)) {
      throw new Error('工作树含有指向外部或 Git 元数据的链接，无法复制。')
    }
  }
}

function validManifest(value: unknown): value is CopyManifest {
  return (
    typeof value === 'object' &&
    value !== null &&
    'version' in value &&
    value.version === 1 &&
    'head' in value &&
    typeof value.head === 'string' &&
    /^([0-9a-f]{40}|[0-9a-f]{64})$/.test(value.head) &&
    'name' in value &&
    typeof value.name === 'string' &&
    'repository' in value &&
    typeof value.repository === 'string'
  )
}

export async function importWorktreeCopyCommit(
  repo: string,
  scratch: string,
  head: string
): Promise<void> {
  await gitExecFileAsync(
    [
      'fetch',
      '--no-tags',
      '--no-write-fetch-head',
      gitPath(repo, join(scratch, 'parts', 'commits.bundle')),
      'HEAD'
    ],
    { cwd: repo }
  )
  await gitExecFileAsync(['cat-file', '-e', `${head}^{commit}`], { cwd: repo })
}

export async function restoreWorktreeCopy(
  scratch: string,
  target: string,
  head: string
): Promise<void> {
  if ((await readHead(target)) !== head) {
    throw new Error('新建工作树的提交与来源不一致。')
  }
  const patch = join(scratch, 'parts', 'index.patch')
  if ((await lstat(patch)).size) {
    await gitExecFileAsync(['apply', '--cached', '--binary', '--', gitPath(target, patch)], {
      cwd: target
    })
  }
  const files = join(scratch, 'files')
  for (const entry of await readdir(target)) {
    if (!gitMetadata(entry)) {
      await rm(join(target, entry), { recursive: true, force: true })
    }
  }
  for (const entry of await readdir(files)) {
    await cp(join(files, entry), join(target, entry), {
      recursive: true,
      verbatimSymlinks: true,
      errorOnExist: true,
      force: false
    })
  }
}
