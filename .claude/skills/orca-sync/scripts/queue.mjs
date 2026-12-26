import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { catalog } from './catalog.mjs'
import { requirements } from './points.mjs'

const [side, k, impactFile, scopeFile, answersFile, ...extra] = process.argv.slice(2)
const sha = (s) => typeof s === 'string' && /^[a-f0-9]{40}$/.test(s)
assert(
  ['sync', 'eval'].includes(side) && sha(k) && scopeFile && !extra.length,
  'queue.mjs sync|eval K IMPACT SCOPE [ANSWERS]'
)
const read = (f) => JSON.parse(readFileSync(f, 'utf8').replace(/^\uFEFF/, ''))
const { commits, rows } = read(impactFile)
assert(commits.length === 4 && commits.every(sha) && rows.length, '须用含候选的四方清单')
// git ls-tree without a pathspec is scoped to the working directory.
const directory = fileURLToPath(new URL('../../../../', import.meta.url))
const inventory = fileURLToPath(new URL('./inventory.mjs', import.meta.url))
const rebuilt = JSON.parse(
  execFileSync(process.execPath, [inventory, ...commits], {
    cwd: directory,
    encoding: 'utf8',
    maxBuffer: 128 * 1024 * 1024
  })
)
assert.deepEqual(rebuilt.commits, commits, '四方版本不符')
const hash = (data) => createHash('sha256').update(JSON.stringify(data)).digest('hex')
assert.equal(hash(rows), hash(rebuilt.rows), '四方清单缺行或内容改变')
const { behaviors, links, digest } = catalog((p) =>
  execFileSync('git', ['show', `${k}:${p}`], {
    cwd: directory,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024
  })
)
const scope = read(scopeFile)
assert(
  sha(scope.tool) && Array.isArray(scope.extra) && Array.isArray(scope.conflicts),
  '缺工具版本、真实冲突或额外发现'
)
assert.equal(
  execFileSync('git', ['rev-parse', 'HEAD'], { cwd: directory, encoding: 'utf8' }).trim(),
  scope.tool,
  '工具版本不符'
)
assert(
  scope.conflicts.every((p) => typeof p === 'string' && p.trim()),
  '冲突路径无效'
)
const conflicts = new Set(scope.conflicts)
const touched = new Set()
const intersections = new Map()
const tasks = new Map()
function add(key, role, risk, group, subject) {
  assert(!tasks.has(key), `重复任务 ${key}`)
  tasks.set(key, { key, role, risk, group, subject })
}
// Identity proves transport only. Escalate dependencies separately from path equality.
let exact = 0
for (const r of rows) {
  const { path, group, candidateResult } = r
  assert(path && candidateResult, '缺少路径或候选归属')
  const conflict = conflicts.delete(path)
  if (conflict || group !== 'monica-only' || !r.preserved) {
    for (const scene of links.get(path) ?? []) {
      touched.add(scene)
      if (group !== 'monica-only' && group !== 'candidate-only') {
        const paths = intersections.get(scene) ?? []
        paths.push(path)
        intersections.set(scene, paths)
      }
    }
  }
  if (
    !conflict &&
    ((group === 'upstream-only' && ['upstream', 'removed-upstream'].includes(candidateResult)) ||
      (group === 'same-result' && candidateResult === 'both-match') ||
      (group === 'monica-only' && r.preserved === true))
  ) {
    exact++
    continue
  }
  add(
    `file/${path}`,
    'upstream',
    conflict || ['monica', 'upstream', 'removed-upstream'].includes(candidateResult) ? 2 : 1,
    path.slice(0, path.lastIndexOf('/') + 1),
    { ...r, conflict }
  )
}
for (const path of conflicts) {
  add(`file/${path}`, 'upstream', 2, 'conflict', { path, conflict: true })
}
for (const row of behaviors.values()) {
  const risk =
    !row.verified ||
    row.gap ||
    /权限|授权|跨主机|重启|迁移|持久|删除|只读/.test(row.title + row.expected + row.environment)
      ? 2
      : row.scenes.some((s) => touched.has(s))
        ? 1
        : 0
  for (const req of requirements(row)) {
    add(
      req.key,
      side === 'sync' ? 'preservation' : 'regression',
      req.dependencies ? 2 : risk,
      row.group,
      { ...req, title: row.title, action: row.action, sources: row.sources }
    )
  }
}
for (const { id, reason } of scope.extra) {
  assert(
    typeof id === 'string' && id.trim() && typeof reason === 'string' && reason.trim(),
    '缺少独立发现或依据'
  )
  add(`extra/${id}`, side === 'sync' ? 'impact' : 'challenge', 2, 'extra', { reason })
}
const fingerprint = createHash('sha256')
  .update(JSON.stringify({ side, k, digest, commits, rows, scope, tasks: [...tasks.values()] }))
  .digest('hex')
const total = tasks.size
const unresolved = []
if (answersFile) {
  const answers = read(answersFile)
  assert(answers.fingerprint === fingerprint && Array.isArray(answers.items), '输入已变，重新核对')
  for (const item of answers.items) {
    const { key, status, location, trigger, result, agent, basis, challenge } = item
    const task = tasks.get(key)
    assert(tasks.delete(key), `重复或未知回传 ${key}`)
    assert(
      ['已核', '发现', '未核'].includes(status) &&
        [location, trigger, result, agent].every((v) => typeof v === 'string' && v.trim()),
      `缺少逐项依据 ${key}`
    )
    if (status !== '已核') {
      unresolved.push(item)
    } else if (task.risk > 0) {
      assert(
        [basis, challenge].every((v) => typeof v === 'string' && v.trim()),
        `需给出对照版本的依据及具体反例核对结果 ${key}`
      )
    }
  }
}
const groups = new Map()
for (const task of [...tasks.values()].sort((a, b) => b.risk - a.risk)) {
  const { role, risk, group } = task
  const key = JSON.stringify([role, risk, group])
  const list = groups.get(key) ?? []
  const limit = risk === 2 ? 2 : role === 'upstream' ? 3 : [12, 6][risk]
  if (!list.length || list.at(-1).length >= limit) {
    list.push([])
  }
  list.at(-1).push(task)
  groups.set(key, list)
}
const batches = [...groups.values()].flat()
const scenes = [...intersections]
  .map(([scene, paths]) => ({
    scene,
    paths,
    ids: [...behaviors.values()].filter((r) => r.scenes.includes(scene)).map((r) => r.id)
  }))
  .sort((a, b) => b.paths.length - a.paths.length)
console.log(
  JSON.stringify(
    {
      side,
      k,
      commits,
      tool: scope.tool,
      fingerprint,
      total,
      exact,
      scenes,
      pending: tasks.size,
      unresolved,
      batches
    },
    null,
    2
  )
)
if (answersFile && (tasks.size || unresolved.length)) {
  process.exitCode = 1
}
