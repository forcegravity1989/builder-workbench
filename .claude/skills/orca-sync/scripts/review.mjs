import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { catalog, checkTransition } from './catalog.mjs'

function git(...args) {
  return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
}
function commit(ref) {
  return git('rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`).trim()
}
function changed(from, to) {
  return git('diff', '--no-renames', '--name-only', '-z', from, to, '--')
    .split('\0')
    .filter(Boolean)
}
function print(value) {
  console.log(JSON.stringify(value, null, 2))
}

const [mode, mainRef, targetRef, file, ...extra] = process.argv.slice(2)
const { release, behaviors, links, digest } = catalog()
const rows = [...behaviors.values()]
if (mode === 'matrix') {
  const retire = process.argv.slice(5)
  assert(
    mainRef === undefined ||
      (mainRef.trim() &&
        mainRef !== '--retire' &&
        (targetRef === undefined || (targetRef === '--retire' && retire.length))),
    '用法 matrix BASE --retire M001/key ...'
  )
  if (mainRef) {
    checkTransition(
      git('show', `${commit(mainRef)}:ref/orca-customizations/behaviors.js`),
      behaviors,
      retire
    )
  }
  print({
    release,
    ...(retire.length ? { retire } : {}),
    behaviors: rows.length,
    verified: rows.filter((row) => row.verified).length,
    pending: rows.filter((row) => !row.verified).length,
    paths: links.size,
    gaps: rows.filter((row) => row.gap).map((row) => row.id)
  })
  process.exit(0)
}
assert(
  ['plan', 'check'].includes(mode) &&
    mainRef &&
    targetRef &&
    (mode === 'check') === Boolean(file) &&
    !extra.length,
  'Usage: node review.mjs matrix [BASE [--retire ID...]] | plan MAIN TARGET | check MAIN TARGET REVIEW.json'
)

const main = commit(mainRef)
const target = commit(targetRef)
const index = git('show', `${main}:ref/orca-customizations/README.md`)
const since = index.match(/^增量核对起点：`([0-9a-f]{40})`/m)?.[1]
assert(since, '主干缺少增量核对起点，不能推断本轮范围')
const before = catalog((path) => git('show', `${main}:${path}`))
assert.equal(before.release, release, '在切换上游基线前核对本轮增量')
checkTransition(git('show', `${main}:ref/orca-customizations/behaviors.js`), behaviors)
const upstream = git('show', `${main}:ref/upstream.md`).match(
  /^\| 源码锚点\s*\|\s*([a-f0-9]{40})\s*\|/m
)?.[1]
assert(
  upstream && commit(`refs/tags/${release}`) === upstream,
  '已采用版本的标签与上游源码锚点不符'
)
const log = git(
  'log',
  '--first-parent',
  '--reverse',
  '--format=%H%x09%P%x09%s',
  `${since}..${main}`,
  '--'
).trimEnd()
const entries = []
let parent = since
let batch = 0
let size = 0
for (const line of log ? log.split('\n') : []) {
  const [sha, parents, ...subject] = line.split('\t')
  const title = subject.join('\t')
  assert.equal(parents.split(' ')[0], parent, '主干第一父链不连续，核对起点或补齐 Git 历史')
  const paths = changed(parent, sha)
  const pr =
    title.match(/^Merge pull request #(\d+)\b/)?.[1] ?? title.match(/\(#(\d+)\)$/)?.[1] ?? null
  const included = parents.includes(' ')
    ? git('rev-list', `${parent}..${sha}`).trim().split('\n')
    : [sha]
  const cited = rows
    .filter((r) => {
      const sources = [...r.sources, ...(before.behaviors.get(r.id)?.sources ?? [])]
      return sources.some(
        (s) => s === pr || (s.length >= 7 && included.some((h) => h.startsWith(s)))
      )
    })
    .map((r) => r.id)
  if (!size || size >= 10 || paths.length >= 100) {
    batch++
    size = 0
  }
  entries.push({ batch, sha, pr, title, paths, cited })
  size = paths.length >= 100 ? 10 : size + 1
  parent = sha
}
assert.equal(parent, main, '起点必须在主干第一父链上')
const touched = new Set(changed(upstream, target))
function hits(view) {
  const scenes = new Set(
    [...view.links].filter(([path]) => touched.has(path)).flatMap(([, names]) => names)
  )
  return [...view.behaviors.values()]
    .filter((r) => r.scenes.some((name) => scenes.has(name)))
    .map((r) => r.id)
}
const intersect = [...touched].filter((p) => links.has(p) || before.links.has(p))
const watch = [...new Set([...hits(before), ...hits({ links, behaviors })])]
const anchors = { since, main, upstream, target, digest }
if (mode === 'plan') {
  print({
    anchors,
    watch,
    entries: entries.map((e) => ({ ...e, disposition: '', ids: [], reason: '' })),
    extra: []
  })
} else {
  const sheet = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
  assert.deepEqual(sheet.anchors, anchors, '起点、版本或矩阵变了，重新生成和核对')
  assert.deepEqual(sheet.watch, watch, '自动范围被修改')
  assert(Array.isArray(sheet.entries) && sheet.entries.length === entries.length, '回传条数不符')
  const pending = new Map(entries.map((e) => [e.sha, e]))
  const selected = new Set(watch)
  function include(ids, reason, key) {
    assert(typeof reason === 'string' && reason.trim(), `缺少核对依据 ${key}`)
    assert(Array.isArray(ids) && ids.length === new Set(ids).size, `编号应为不重复的数组 ${key}`)
    for (const id of ids) {
      assert(behaviors.has(id), `未知行为 ${id}`)
      selected.add(id)
    }
  }
  for (const { ids, reason, disposition, ...identity } of sheet.entries) {
    const expected = pending.get(identity.sha)
    assert(expected, `重复或多余的提交 ${identity.sha}`)
    assert.deepEqual(identity, expected, `批次或原始清单不一致 ${identity.sha}`)
    include(ids, reason, identity.sha)
    assert.equal(
      disposition,
      ids.length ? 'affected' : 'no-impact',
      `需明确有影响或无影响 ${identity.sha}`
    )
    assert(
      expected.cited.every((id) => ids.includes(id)),
      `漏掉已有来源编号 ${identity.sha}`
    )
    pending.delete(identity.sha)
  }
  assert(!pending.size, '有提交未处理')
  assert(Array.isArray(sheet.extra), '缺少间接影响列表')
  for (const { id, reason } of sheet.extra) {
    include([id], reason, '间接影响')
  }
  const priority = rows.filter((r) => selected.has(r.id) || r.gap)
  print({
    anchors,
    changes: entries.length,
    paths: intersect.length,
    total: rows.length,
    noImpact: sheet.entries
      .filter((e) => e.disposition === 'no-impact')
      .map((e) => ({ sha: e.sha, reason: e.reason })),
    ids: priority.map((r) => r.id).join(' '),
    checklist: priority
  })
}
