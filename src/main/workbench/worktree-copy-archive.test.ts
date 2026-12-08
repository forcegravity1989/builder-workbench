import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { expect, it } from 'vitest'
import {
  exportWorktreeCopy,
  importWorktreeCopyCommit,
  restoreWorktreeCopy,
  stageWorktreeCopy
} from './worktree-copy-archive'

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()

it('rebuilds an independent worktree with unpublished commits, index and ignored files', async () => {
  const root = await mkdtemp(join(tmpdir(), 'bw-worktree-copy-test-'))
  const source = join(root, 'source')
  const target = join(root, 'target')
  const checkout = join(root, 'checkout')
  const outbound = join(root, 'outbound')
  const inbound = join(root, 'inbound')
  try {
    await Promise.all([source, outbound, inbound].map((path) => mkdir(path)))
    git(source, 'init', '-q')
    git(source, 'config', 'user.name', 'Fixture')
    git(source, 'config', 'user.email', 'fixture@example.invalid')
    git(source, 'config', 'core.autocrlf', 'false')
    await writeFile(join(source, '.gitignore'), 'sample.log\n')
    await writeFile(join(source, 'task.txt'), 'base\n')
    git(source, 'add', '.')
    git(source, '-c', 'commit.gpgSign=false', 'commit', '-qm', 'base')
    git(root, 'clone', '-q', source, target)
    await writeFile(join(source, 'task.txt'), 'unpublished\n')
    git(source, '-c', 'commit.gpgSign=false', 'commit', '-qam', 'unpublished')
    await writeFile(join(source, 'task.txt'), 'staged\n')
    git(source, 'add', 'task.txt')
    await writeFile(join(source, 'task.txt'), 'unstaged\n')
    await writeFile(join(source, 'sample.log'), 'ignored fixture\n')
    await writeFile(join(source, 'new.txt'), 'untracked fixture\n')

    const snapshot = await exportWorktreeCopy({
      root: source,
      scratch: outbound,
      name: 'task',
      repository: 'example.invalid/team/project'
    })
    const manifest = await stageWorktreeCopy(snapshot, inbound)
    await importWorktreeCopyCommit(target, inbound, manifest.head)
    git(target, 'worktree', 'add', '-qb', 'copy', checkout, manifest.head)
    await restoreWorktreeCopy(inbound, checkout, manifest.head)

    expect(git(checkout, 'rev-parse', 'HEAD')).toBe(git(source, 'rev-parse', 'HEAD'))
    expect(git(checkout, 'show', ':task.txt')).toBe('staged')
    await expect(readFile(join(checkout, 'task.txt'), 'utf8')).resolves.toBe('unstaged\n')
    await expect(readFile(join(checkout, 'sample.log'), 'utf8')).resolves.toBe('ignored fixture\n')
    await expect(readFile(join(checkout, 'new.txt'), 'utf8')).resolves.toBe('untracked fixture\n')
  } finally {
    if (dirname(root) === tmpdir()) await rm(root, { recursive: true, force: true })
  }
})
