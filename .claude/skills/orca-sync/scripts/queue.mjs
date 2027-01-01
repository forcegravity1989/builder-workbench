import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { catalogAt } from './catalog.mjs'
import { requirements } from './points.mjs'

const read = (f) => JSON.parse(readFileSync(f, 'utf8').replace(/^\uFEFF/, ''))
const sha = (s) => typeof s === 'string' && /^[a-f0-9]{40}$/.test(s)
export function inspectQueue(side, k, impactFile, scopeFile, answersFile, ...extra) {
  assert(
    ['sync', 'eval'].includes(side) && sha(k) && scopeFile && !extra.length,
    'queue.mjs sync|eval K IMPACT SCOPE [ANSWERS]'
  )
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
  const { behaviors, links, digest } = catalogAt(k, directory)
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
  const text = (v) => typeof v === 'string' && v.trim()
  const unassigned = new Map()
  const tasks = new Map()
  function add(key, role, risk, group, subject) {
    assert(!tasks.has(key), `重复任务 ${key}`)
    tasks.set(key, { key, role, risk, group, subject, paths: [] })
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
    // Where both sides changed independently, an adaptation can lose either promise.
    const needs = []
    if (
      !['candidate-only', 'upstream-only'].includes(group) &&
      !['monica', 'both-match'].includes(candidateResult)
    ) {
      needs.push('B')
    }
    if (
      !['candidate-only', 'monica-only'].includes(group) &&
      !['upstream', 'removed-upstream', 'both-match'].includes(candidateResult)
    ) {
      needs.push('N')
    }
    unassigned.set(path, { ...r, conflict, needs })
  }
  for (const path of conflicts) {
    unassigned.set(path, { path, conflict: true, needs: [] })
  }
  for (const row of behaviors.values()) {
    const risk =
      !row.verified ||
      row.gap ||
      /权限|授权|跨主机|重启|迁移|持久|删除|只读/.test(
        row.title + row.action + row.expected + row.environment
      )
        ? 2
        : row.scenes.some((s) => touched.has(s))
          ? 1
          : 0
    for (const req of requirements(row)) {
      const point = row.changes?.[req.key.split('/')[1]]
      add(
        req.key,
        side === 'sync' ? 'preservation' : 'regression',
        req.dependencies || point?.type.startsWith('Orca') ? 2 : risk,
        row.group,
        {
          ...req,
          title: row.title,
          label: point?.label,
          source: point?.source,
          type: point?.type,
          origin: point?.origin,
          owner: point?.owner,
          exit: point?.exit,
          orca: row.orca,
          scenes: row.scenes,
          action: row.action,
          environment: row.environment,
          sources: row.sources,
          history: row.history
        }
      )
    }
  }
  for (const { id, action, expected, reason, role } of scope.extra) {
    assert([id, action, expected, reason].every(text), '补查须有编号、动作、预期及依据')
    assert(['upstream', side === 'sync' ? 'impact' : 'challenge'].includes(role), '补查角色不符')
    add(`extra/${id}`, role, 2, 'extra', { action, expected, reason })
  }
  // A file can support several independent outcomes. Never dispatch a directory as a verdict.
  const paths = new Set(unassigned.keys())
  assert(Array.isArray(scope.routes), '缺少路径分配表')
  for (const { key, paths: assigned } of scope.routes) {
    const task = tasks.get(key)
    assert(
      task && Array.isArray(assigned) && assigned.length && !task.paths.length,
      `无效或重复分配 ${key}`
    )
    assert(new Set(assigned).size === assigned.length, `路径重复 ${key}`)
    for (const path of assigned) {
      assert(paths.has(path), `不在待解释差异内 ${path}`)
      const entry = unassigned.get(path)
      if (entry) {
        const direction = task.role === 'upstream' ? 'N' : 'B'
        entry.needs = entry.needs.filter((side) => side !== direction)
        if (!entry.needs.length) {
          unassigned.delete(path)
        }
      }
    }
    task.paths = assigned
    task.risk = 2
  }
  const fingerprint = createHash('sha256')
    .update(JSON.stringify({ side, k, digest, commits, rows, scope, tasks: [...tasks.values()] }))
    .digest('hex')
  const total = tasks.size
  const unresolved = []
  const outcomes = { kept: [], lost: [], existing: [], pending: [] }
  const statuses = new Map([
    ['保留', 'kept'],
    ['回退', 'lost'],
    ['既有缺口', 'existing'],
    ['未核', 'pending']
  ])
  let evidence
  if (answersFile) {
    assert(!unassigned.size, '仍有差异未分配到具体操作')
    const answers = read(answersFile)
    evidence = answers.items
    assert(
      answers.fingerprint === fingerprint && Array.isArray(answers.items),
      '输入已变，重新核对'
    )
    for (const item of answers.items) {
      const { key, status, location, trigger, result, agent, basis, challenge } = item
      const task = tasks.get(key)
      assert(tasks.delete(key), `重复或未知回传 ${key}`)
      const w = !key.startsWith('extra/')
      assert(
        (w ? statuses.has(status) : ['已核', '发现', '未核'].includes(status)) &&
          [result, agent].every(text),
        `缺少结论或执行记录 ${key}`
      )
      if (status !== '未核') {
        assert(text(trigger), `缺少实际操作 ${key}`)
        if (task.paths.length) {
          assert(
            location && typeof location === 'object' && !Array.isArray(location),
            `须逐路径举证 ${key}`
          )
          assert.deepEqual(
            Object.keys(location).sort(),
            [...task.paths].sort(),
            `路径证据不符 ${key}`
          )
          assert(Object.values(location).every(text), `缺少路径依据 ${key}`)
        } else {
          assert(text(location), `缺少定位依据 ${key}`)
        }
      }
      if (w) {
        assert(!task.subject.history || status === '未核', `待梳理行为须先补齐基线 ${key}`)
        outcomes[statuses.get(status)].push(key)
      }
      if (status !== '未核' && (w || task.risk > 0)) {
        assert([basis, challenge].every(text), `需给出对照版本的依据及具体反例核对结果 ${key}`)
      }
      if (['回退', '发现', '未核'].includes(status)) {
        unresolved.push(item)
      }
    }
  }
  for (const key of tasks.keys()) {
    if (!key.startsWith('extra/')) {
      outcomes.pending.push(key)
    }
  }
  const scenes = [...intersections]
    .map(([scene, paths]) => ({
      scene,
      paths,
      ids: [...behaviors.values()].filter((r) => r.scenes.includes(scene)).map((r) => r.id)
    }))
    .sort((a, b) => b.paths.length - a.paths.length)
  return {
    side,
    k,
    commits,
    tool: scope.tool,
    fingerprint,
    total,
    outcomes,
    evidence,
    exact,
    scenes,
    pending: tasks.size,
    unresolved,
    unassigned: [...unassigned.values()],
    operations: [...tasks.values()].sort((a, b) => b.risk - a.risk)
  }
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const result = inspectQueue(...process.argv.slice(2))
  const { evidence, ...plan } = result
  console.log(JSON.stringify(plan, null, 2))
  if (evidence && (result.pending || result.unresolved.length || result.unassigned.length)) {
    process.exitCode = 1
  }
}
