import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import path from 'node:path'

const cwd = path.resolve(import.meta.dirname, '../..')
const options = { cwd, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 }
const git = (...args) => execFileSync('git', args, options).trim()
const inputs = [
  'tests',
  'src',
  'ref/orca-customizations',
  '.claude/skills/orca-sync/scripts',
  '.claude/skills/orca-sync-eval',
  'config',
  'package.json',
  'pnpm-lock.yaml'
]

function identity(revision) {
  // Revisions before the shared browser checks used the smaller snapshot input set.
  const bridge = git('ls-tree', revision, '--', 'tests/monica-e2e/support/browser-sync-checks.ts')
  const sources = bridge
    ? inputs
    : inputs.filter((name) => name !== '.claude/skills/orca-sync-eval')
  const tree = git('ls-tree', revision, '--', ...sources)
  return { revision, fingerprint: createHash('sha256').update(tree).digest('hex') }
}

export function snapshotIdentity() {
  const current = identity(git('rev-parse', 'HEAD'))
  assert(
    !git('status', '--porcelain', '--untracked-files=normal', '--', ...inputs),
    '请在用例、矩阵及依赖源码无改动的工作树生成清单'
  )
  return current
}

function checksum({ revision, fingerprint }, bindings, plainIds) {
  return createHash('sha256')
    .update(
      JSON.stringify(
        plainIds === undefined
          ? [revision, fingerprint, bindings]
          : [revision, fingerprint, bindings, plainIds]
      )
    )
    .digest('hex')
}

export function snapshotText(start, bindings, plainIds) {
  return JSON.stringify(
    { ...start, bindings, plainIds, checksum: checksum(start, bindings, plainIds) },
    null,
    2
  )
}

function legacyIndex(revision, file) {
  const parts = git('show', `${revision}:${file}`).split(String.fromCharCode(96))
  assert(
    parts.length === 3 &&
      parts[0] === 'globalThis.monicaCaseIndex = JSON.parse(String.raw' &&
      parts[2] === ')',
    '基线用例索引格式不符'
  )
  return JSON.parse(parts[1])
}

// Never run test code extracted from a supplied revision.
function caseSnapshotAt(base, file, current) {
  assert(/^[a-f0-9]{7,40}$/.test(base), '需要矩阵提交哈希')
  const revision = git('rev-parse', '--verify', `${base}^{commit}`)
  const target = 'ref/orca-customizations/case-index.js'
  const files = git(
    'ls-tree',
    '--name-only',
    revision,
    '--',
    target,
    'ref/orca-customizations/baseline.json'
  ).split('\n')
  if (files.includes(target)) {
    assert.equal(files.length, 1, '分散存储的矩阵不应提交生成索引')
    assert(!file, '旧版提交直接使用同版索引，请移除清单参数')
    return { bindings: legacyIndex(revision, target) }
  }
  const wanted = identity(revision)
  if (!file) {
    const help = `请在可信的 ${
      revision
    } 工作树运行 node tests/monica-e2e/inventory.mjs --snapshot <文件>，再传入该文件`
    assert.equal(identity(git('rev-parse', 'HEAD')).fingerprint, wanted.fingerprint, help)
    assert(!git('status', '--porcelain', '--untracked-files=normal', '--', ...inputs), help)
    if (current) {
      return { bindings: current }
    }
  }
  const snapshot = JSON.parse(
    file
      ? readFileSync(file, 'utf8')
      : execFileSync(
          process.execPath,
          ['tests/monica-e2e/inventory.mjs', '--snapshot', '-'],
          options
        )
  )
  const { bindings, fingerprint, plainIds } = snapshot
  assert(
    fingerprint === wanted.fingerprint &&
      (!file || snapshot.revision === revision) &&
      snapshot.checksum === checksum(snapshot, bindings, plainIds),
    '用例清单与指定矩阵提交不符'
  )
  assert(
    bindings &&
      Object.keys(bindings).length &&
      Object.entries(bindings).every(
        ([key, ids]) =>
          /^M\d{3,}\/[^/]+(?:\/[^/]+)?$/.test(key) &&
          Array.isArray(ids) &&
          ids.length &&
          new Set(ids).size === ids.length &&
          ids.every((id) => /^M\d{3,}-\d{2,}$/.test(id))
      ),
    '用例清单缺失或格式无效'
  )
  if (plainIds !== undefined) {
    const ids = new Set(Object.values(bindings).flat())
    assert(
      Array.isArray(plainIds) &&
        new Set(plainIds).size === plainIds.length &&
        plainIds.every((id) => ids.has(id)),
      '用例清单中的普通脚本编号无效'
    )
  }
  return { bindings, plainIds }
}

export function caseIndexAt(base, file, current) {
  return caseSnapshotAt(base, file, current).bindings
}

export function caseScriptAt(revision, file) {
  const { bindings, plainIds } = caseSnapshotAt(revision, file)
  return caseScript(bindings, plainIds)
}

export function caseScript(bindings, plainIds) {
  const encode = (value) => JSON.stringify(value).replaceAll('<', '\\u003c')
  const methods = plainIds === undefined ? '' : `globalThis.monicaScriptIds = ${encode(plainIds)};`
  return `${methods}globalThis.monicaCaseIndex = ${encode(bindings)}`
}
