import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'

const hash = (text) => createHash('sha256').update(text).digest('hex')
const read = (file) => JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
const decisions = ['未发现遗漏', '同步遗漏', '矩阵漏项', '用例漏测', '证据不足', '误判']
import { catalog } from '../orca-sync/scripts/catalog.mjs'

// Use the synchronizer's frozen checklist for priority only. It cannot narrow the pilot.
function priority(root, versions, digest) {
  const file = path.join(root, 'checklist.json')
  if (!existsSync(file)) {
    return null
  }
  const list = read(file)
  assert(
    list.anchors.main === versions.base && list.anchors.digest === digest,
    'checklist 与基线或冻结目录不符'
  )
  return list.checklist.map((item) => item.id)
}
function readReviews(dir, stage, plan) {
  const file = path.join(dir, `${stage}-results.json`)
  if (!existsSync(file)) {
    return {}
  }
  const response = read(file)
  assert.equal(response.fingerprint, plan.fingerprint, '检视输入已变化，保留旧证据并重新检视')
  const remaining = new Set(plan.batches.flatMap((batch) => batch.map((item) => item.id)))
  const items = {}
  for (const { id, verdict, reason, evidence } of response.items) {
    assert(remaining.delete(id) && decisions.includes(verdict), '无效或重复的检视项')
    assert(
      [reason, evidence].every((s) => typeof s === 'string' && s.trim()),
      '缺少检视理由或证据定位'
    )
    items[id] = { verdict, reason, evidence }
  }
  return items
}

export function review({ root, revision, tool, versions, ids, runs, source }) {
  const folder = path.join(root, 'reviews')
  mkdirSync(folder, { recursive: true })
  const { behaviors, digest } = catalog(source)
  const prioritized = priority(root, versions, digest)
  const rows = [...behaviors.values()]
  const results = {}
  const writes = []
  const checklist = prioritized ? hash(readFileSync(path.join(root, 'checklist.json'))) : null
  for (const [stage, sha] of Object.entries(versions)) {
    const groups = new Map()
    for (const item of rows) {
      const { id, group } = item
      if (!ids.includes(id)) {
        continue
      }
      if (!groups.has(group)) {
        groups.set(group, [])
      }
      const stages = stage === 'base' ? ['base'] : ['base', stage]
      const evidence = stages.map((key) => {
        const run = runs[id][key]
        return run
          ? {
              file: `${key}/${id}/result.json`,
              status: run.status,
              digest: hash(JSON.stringify(run))
            }
          : { stage: key, status: '未验' }
      })
      groups.get(group).push({ ...item, priority: prioritized?.includes(id) ?? null, evidence })
    }
    const batches = [...groups.values()].sort(
      (a, b) => Number(b.some((r) => r.priority)) - Number(a.some((r) => r.priority))
    )
    const plan = { revision, checklist, tool, base: versions.base, stage, sha, batches, decisions }
    plan.fingerprint = hash(JSON.stringify(plan))
    const file = path.join(folder, `${stage}-plan.json`)
    writes.push({ file, plan })
    results[stage] = readReviews(folder, stage, plan)
  }
  for (const { file, plan } of writes) {
    writeFileSync(file, JSON.stringify(plan, null, 2))
  }
  return {
    results,
    catalogCount: rows.length,
    priorityOutsidePilot: prioritized?.filter((id) => !ids.includes(id))
  }
}
