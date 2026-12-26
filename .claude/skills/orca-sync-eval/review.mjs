import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { readInventory } from './inventory.mjs'
import { catalog } from '../orca-sync/scripts/catalog.mjs'
import { requirements, validateProof } from '../orca-sync/scripts/points.mjs'

const hash = (text) => createHash('sha256').update(text).digest('hex')
const read = (file) => JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
const decisions = ['未发现遗漏', '同步遗漏', '矩阵漏项', '用例漏测', '证据不足', '误判']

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

const text = (s) => typeof s === 'string' && s.trim()
function readReviews(dir, stage, plan, runs) {
  const file = path.join(dir, `${stage}-results.json`)
  if (!existsSync(file)) {
    return {}
  }
  const response = read(file)
  assert.equal(response.fingerprint, plan.fingerprint, '检视输入已变化，保留旧证据并重新检视')
  const entries = new Map(plan.batches.flat().map((item) => [item.id, item]))
  const remaining = new Set(entries.keys())
  const items = {}
  for (const {
    id,
    verdict,
    reason,
    evidence,
    coverage,
    manual,
    cause,
    historyBasis,
    proof
  } of response.items) {
    assert(remaining.delete(id) && decisions.includes(verdict), '无效或重复的检视项')
    assert(text(reason) && text(evidence), '缺少检视理由或证据定位')
    assert(['完整实测', '部分实测', '源码快检', '未核'].includes(coverage), `缺少证据范围 ${id}`)
    if (!entries.get(id).verified && verdict === '未发现遗漏') {
      assert(coverage !== '未核' && text(historyBasis), `待梳理项必须补原始依据和核对证据 ${id}`)
    }
    if (coverage === '完整实测') {
      validateProof(entries.get(id), proof, runs[id]?.[stage])
    }
    if (manual) {
      assert(text(manual.reason) && text(manual.action), `上机项须给出原因和具体动作 ${id}`)
    }
    if (stage === 'base') {
      assert(verdict !== '同步遗漏' && cause !== '新增回退', '基线不能归因同步回退')
    }
    if (cause) {
      assert(['脚本', '环境', '既有缺口', '新增回退', '待定位'].includes(cause), `需分诊 ${id}`)
    }
    items[id] = { verdict, reason, evidence, coverage, manual, cause, historyBasis, proof }
  }
  return items
}

// Larger batches require an explicit no-impact finding. Absence from the sync checklist is insufficient.
function route(item, hint) {
  const images = item.evidence.reduce((n, e) => n + (e.images || 0), 0)
  const failed = item.evidence.some((e) => ['失败', '阻断'].includes(e.status))
  const sensitive =
    hint === 'sensitive' ||
    (!item.verified && !hint) ||
    /权限|授权|跨主机|双机|持久|重启|只读|撤销/.test(
      [item.environment, item.title, item.action, item.expected].join(' ')
    )
  const conflict = hint === 'conflict'
  const roles = []
  if (sensitive) {
    roles.push(!item.verified && !hint ? '先核历史依据' : '权限与持久化')
  }
  if (failed) {
    roles.push('异常分诊')
  }
  if (conflict) {
    roles.push('冲突适配')
  }
  if (images) {
    roles.push('读数与画面')
  }
  if (!roles.length) {
    roles.push(
      hint === 'own' && !item.priority
        ? '自研未改'
        : hint === 'journey' || (!item.hasCdpCase && !hint)
          ? '交互路径'
          : '间接依赖'
    )
  }
  const limit = sensitive
    ? 2
    : failed
      ? 3
      : conflict
        ? 4
        : images
          ? 5
          : roles[0] === '自研未改'
            ? 15
            : roles[0] === '交互路径'
              ? 4
              : 8
  return { role: roles.join('、'), limit, images }
}

export function review({ root, revision, tool, versions, ids, runs, source }) {
  const folder = path.join(root, 'reviews')
  mkdirSync(folder, { recursive: true })
  const { behaviors, digest } = catalog(source)
  const catalogIds = [...behaviors.keys()]
  const checklist = readChecklist(root, versions.base, digest, behaviors)
  const inventory = readInventory(root, versions.base, catalogIds, revision)
  const affected = new Set(inventory?.affected)
  const hintsFile = path.join(folder, 'routing.json')
  const hints = existsSync(hintsFile) ? read(hintsFile) : {}
  for (const [id, hint] of Object.entries(hints)) {
    assert(
      behaviors.has(id) &&
        ['own', 'linked', 'conflict', 'sensitive', 'journey'].includes(hint.kind) &&
        text(hint.basis),
      `无效分批依据 ${id}`
    )
  }
  const caseIds = new Set(ids)
  const results = {}
  const writes = []
  for (const [stage, sha] of Object.entries(versions)) {
    const groups = new Map()
    const stages = stage === 'base' ? ['base'] : ['base', stage]
    for (const item of behaviors.values()) {
      const { id, group } = item
      const priority = Boolean(item.gap || affected.has(id) || checklist?.ids.has(id))
      const evidence = stages.map((key) => {
        const run = runs[id]?.[key]
        return run
          ? {
              file: `${key}/${id}/result.json`,
              status: run.status,
              images: run.shots.length,
              digest: hash(JSON.stringify(run))
            }
          : { stage: key, status: '未验' }
      })
      const entry = {
        ...item,
        requirements: requirements(item),
        priority,
        hasCdpCase: caseIds.has(id),
        hint: hints[id],
        evidence
      }
      const { role, limit, images } = route(entry, hints[id]?.kind)
      const key = JSON.stringify([priority, group, role])
      if (!groups.has(key)) {
        groups.set(key, [])
      }
      const list = groups.get(key)
      let last = list.at(-1)
      if (!last || last.items.length >= limit || last.images + images > 12) {
        last = { items: [], images: 0 }
        list.push(last)
      }
      last.items.push({ ...entry, role })
      last.images += images
    }
    const batches = [...groups.values()]
      .flat()
      .map((b) => b.items)
      .sort((a, b) => Number(b[0].priority) - Number(a[0].priority))
    const plan = {
      revision,
      checklist: checklist?.digest ?? null,
      inventory: inventory ? hash(JSON.stringify(inventory)) : null,
      tool,
      base: versions.base,
      stage,
      sha,
      batches,
      decisions
    }
    plan.fingerprint = hash(JSON.stringify(plan))
    writes.push({ file: path.join(folder, `${stage}-plan.json`), plan })
    results[stage] = readReviews(folder, stage, plan, runs)
  }
  for (const { file, plan } of writes) {
    writeFileSync(file, JSON.stringify(plan, null, 2))
  }
  return {
    inventory,
    results,
    catalogIds,
    catalogCount: catalogIds.length,
    fingerprints: Object.fromEntries(writes.map(({ plan }) => [plan.stage, plan.fingerprint])),
    priorityOutsidePilot: checklist ? [...checklist.ids].filter((id) => !caseIds.has(id)) : null,
    missedByChecklist: checklist ? [...affected].filter((id) => !checklist.ids.has(id)) : null,
    priority: [...new Set([...(checklist?.ids ?? []), ...affected])]
  }
}
