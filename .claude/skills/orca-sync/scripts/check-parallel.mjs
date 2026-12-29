import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { catalog, catalogAt, checkTransition } from './catalog.mjs'

const folder = 'ref/orca-customizations'
const source = fileURLToPath(new URL('../../../../ref/orca-customizations/', import.meta.url))
function file(id) {
  assert.match(id, /^M\d+$/)
  return `${folder}/behaviors/${id}.json`
}

// Also isolate Git commands spawned by catalogAt, even when invoked from a hook.
for (const key of Object.keys(process.env)) {
  if (/^GIT_/i.test(key)) {
    delete process.env[key]
  }
}
process.env.GIT_CONFIG_NOSYSTEM = '1'
const cwd = mkdtempSync(join(tmpdir(), 'monica-w-'))
process.env.GIT_CONFIG_GLOBAL = join(cwd, 'no-global-config')
const run = (exe, args) =>
  execFileSync(exe, args, { cwd, encoding: 'utf8', windowsHide: true, stdio: 'pipe' }).trim()
const git = (...args) => run('git', args)
const w = (...args) => run(process.execPath, [`${folder}/w.mjs`, ...args])
const read = (id) => JSON.parse(readFileSync(join(cwd, file(id)), 'utf8'))
const write = (row) => writeFileSync(join(cwd, file(row.id)), `${JSON.stringify(row, null, 2)}\n`)

function commit(message) {
  git('add', '.')
  git('commit', '-m', message)
}

function prepare() {
  git('init', '-b', 'main', '--template=')
  git('config', '--local', 'user.name', 'W test')
  git('config', '--local', 'user.email', 'w@example.test')
  const copy = (path) => copyFileSync(join(source, path), join(cwd, folder, path))
  for (const dir of ['behaviors', 'scenes', 'paths']) {
    mkdirSync(join(cwd, folder, dir), { recursive: true })
  }
  copy('baseline.json')
  copy('w.mjs')
  const files = (dir) => readdirSync(join(source, dir)).filter((name) => name.endsWith('.json'))
  for (const name of files('scenes')) {
    copy(`scenes/${name}`)
  }
  copy(`paths/${files('paths')[0]}`)

  const ids = []
  for (const name of files('behaviors')) {
    const row = JSON.parse(readFileSync(join(source, 'behaviors', name), 'utf8'))
    if (
      row.changes &&
      row.sources.length &&
      row.sources.every((ref) => /^[a-f0-9]{7,40}$/.test(ref))
    ) {
      copy(`behaviors/${name}`)
      ids.push(row.id)
      if (ids.length === 2) {
        break
      }
    }
  }
  assert.equal(ids.length, 2, '需要两条仅引用提交的已核实行为')
  commit('base')
  return ids
}

function branch(name, existing, seed, count) {
  git('switch', '-c', name, 'main')
  const row = read(existing)
  row.title += ` · ${name}`
  write(row)
  const rows = [row]
  for (let i = 0; i < count; i++) {
    const id = w('new')
    assert.match(id, /^M\d{30}$/)
    assert.equal(read(id).id, id)
    const added = { ...seed, id, title: `#1090 ${name}-${i}` }
    write(added)
    rows.push(added)
  }
  const ids = rows.map((item) => item.id)
  w('save', ...ids)
  commit(`#1090 ${name}`)
  assert.deepEqual(git('diff', '--name-only', 'main').split('\n').sort(), ids.map(file).sort())
  const current = catalog(cwd).behaviors
  for (const item of rows) {
    const actual = current.get(item.id)
    for (const key of ['title', 'sources', 'feature', 'changes']) {
      assert.deepEqual(actual[key], item[key])
    }
  }
  return ids.map((id) => [id, current.get(id)])
}

function verifyMerges(first, second) {
  const base = catalogAt(git('rev-parse', 'HEAD'), cwd)
  const seed = read(first)
  const left = branch('issue-1090-a', first, seed, 2)
  const right = branch('issue-1090-b', second, seed, 1)
  assert.equal(new Map([...left, ...right]).size, 5)
  git('switch', 'main')
  let previous = base.behaviors
  for (const [name, updates] of [
    ['issue-1090-a', left],
    ['issue-1090-b', right]
  ]) {
    git('merge', '--no-ff', '--no-edit', name)
    const current = catalog(cwd)
    assert.deepEqual(current.behaviors, new Map([...previous, ...updates]))
    assert.deepEqual(catalogAt(git('rev-parse', 'HEAD'), cwd), current)
    checkTransition(previous, current.behaviors)
    previous = current.behaviors
  }
  console.log('同一 Issue 无 PR 号，两分支新增 2 + 1 条、各改一条，连续合并后完整读回 5 条')
}

function verifyConflict(id) {
  git('switch', '-c', 'title')
  const title = read(id)
  title.title += ' · title'
  write(title)
  w('save', id)
  commit('change title')
  git('switch', 'main')
  const expected = read(id)
  Object.values(expected.changes)[0].expected += ' · expected'
  write(expected)
  w('save', id)
  commit('change expected')
  assert.throws(() => git('merge', '--no-edit', 'title'), { status: 1 })
  assert.equal(git('diff', '--name-only', '--diff-filter=U'), file(id))
  const conflict = readFileSync(join(cwd, file(id)), 'utf8')
  assert.match(conflict, /^<<<<<<< HEAD\r?\n\s*"revision":/m)
  console.log(`${id} 分别改标题和修改点预期，Git 在版本指纹处报冲突`)
}

try {
  const [first, second] = prepare()
  verifyMerges(first, second)
  verifyConflict(first)
} finally {
  rmSync(cwd, { recursive: true, force: true, maxRetries: 3 })
}
