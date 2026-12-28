import { execFileSync } from 'node:child_process'
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  writeFileSync
} from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { requireFixture } from './support.mjs'

const marker = (root) => path.join(root, '.git', 'orca-eval-fixture')
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()

export function createFixture(parent) {
  const root = realpathSync(mkdtempSync(path.join(parent, 'orca-eval-')))
  git(root, 'init', '-q')
  git(
    root,
    '-c',
    'user.name=Test',
    '-c',
    'user.email=test@example.invalid',
    'commit',
    '--allow-empty',
    '-qm',
    'fixture'
  )
  writeFileSync(marker(root), root, { flag: 'wx' })
  return root
}

export function assertFixture(repo) {
  requireFixture(typeof repo === 'string' && path.isAbsolute(repo), '需要专用评测仓绝对路径')
  const root = realpathSync(repo)
  for (const name of ['.git', '.bw']) {
    const entry = lstatSync(path.join(root, name), { throwIfNoEntry: false })
    requireFixture(!entry || (entry.isDirectory() && !entry.isSymbolicLink()), '禁止重定向评测目录')
  }
  requireFixture(
    /^orca-eval-[a-zA-Z0-9]{6}$/.test(path.basename(root)) &&
      lstatSync(marker(root)).isFile() &&
      readFileSync(marker(root), 'utf8') === root &&
      git(root, 'rev-parse', '--show-prefix') === '' &&
      !git(root, 'ls-tree', '--name-only', 'HEAD') &&
      !git(root, 'ls-files'),
    '只允许 fixture.mjs 新建的空仓'
  )
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const repo = createFixture(process.argv[2])
  if (process.argv[3] === 'M147') {
    const legacy = {
      id: path.basename(repo),
      name: 'M147 legacy',
      url: 'http://127.0.0.1/legacy'
    }
    mkdirSync(path.join(repo, '.bw'))
    writeFileSync(
      path.join(repo, '.bw', 'quick-links.json'),
      JSON.stringify({ schemaVersion: 1, links: [legacy] }),
      { flag: 'wx' }
    )
  }
  console.log(repo)
}
