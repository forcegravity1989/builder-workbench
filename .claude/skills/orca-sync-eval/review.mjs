import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { catalog } from '../orca-sync/scripts/catalog.mjs'

const hash = (text) => createHash('sha256').update(text).digest('hex')
const read = (file) => JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
const decisions = ['未发现遗漏', '同步遗漏', '矩阵漏项', '用例漏测', '证据不足', '误判']
const batchSize = 8

function readChecklist(root, base, digest, behaviors) {
  const file = path.join(root, 'checklist.json')
  if (!existsSync(file)) {
    return null
  }
  const text = readFileSync(file, 'utf8')
  const list = JSON.parse(text.replace(/^\uFEFF/, ''))
  assert(
    list.anchors?.main === base && list.anchors?.digest === digest,
    'checklist 与基线或冻结目录不符'
  )
  assert(Array.isArray(list.checklist), '缺少同步清单条目')
  const ids = new Set(list.checklist.map((item) => item.id))
  assert(
    ids.size === list.checklist.length && [...ids].every((id) => behaviors.has(id)),
    '同步清单含重复编号或矩阵外编号'
  )
  return { ids, digest: hash(text) }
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
  const checklist = readChecklist(root, versions.base, digest, behaviors)
  const rows = [...behaviors.values()]
  const caseIds = new Set(ids)
  const results = {}
  const writes = []
  for (const [stage, sha] of Object.entries(versions)) {
    const priorityGroups = new Map()
    const otherGroups = new Map()
    const stages = stage === 'base' ? ['base'] : ['base', stage]
    for (const item of rows) {
      const { id, group } = item
      const priority = checklist?.ids.has(id) ?? null
      const groups = priority ? priorityGroups : otherGroups
      if (!groups.has(group)) {
        groups.set(group, [])
      }
      const evidence = stages.map((key) => {
        const run = runs[id]?.[key]
        return run
          ? {
              file: `${key}/${id}/result.json`,
              status: run.status,
              digest: hash(JSON.stringify(run))
            }
          : { stage: key, status: '未验' }
      })
      groups.get(group).push({ ...item, priority, hasCdpCase: caseIds.has(id), evidence })
    }
    const batches = []
    for (const group of [...priorityGroups.values(), ...otherGroups.values()]) {
      for (let start = 0; start < group.length; start += batchSize) {
        batches.push(group.slice(start, start + batchSize))
      }
    }
    const plan = {
      revision,
      checklist: checklist?.digest ?? null,
      tool,
      base: versions.base,
      stage,
      sha,
      batches,
      decisions
    }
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
    catalogIds: [...behaviors.keys()],
    priorityOutsidePilot: checklist ? [...checklist.ids].filter((id) => !caseIds.has(id)) : null
  }
}
