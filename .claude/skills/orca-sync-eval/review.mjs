import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { catalogAt } from '../orca-sync/scripts/catalog.mjs'
import { seal } from './seal.mjs'
import { readInventory } from './inventory.mjs'
import { inspectQueue } from '../orca-sync/scripts/queue.mjs'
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
    if (coverage === '完整实测' || proof !== undefined) {
      validateProof(entries.get(id), proof, runs[id]?.[stage], coverage === '完整实测')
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

export function review({ root, revision, tool, versions, ids, runs, view }) {
  const folder = path.join(root, 'reviews')
  mkdirSync(folder, { recursive: true })
  const { behaviors, digest } = view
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
  const evidenceIds = {}
  const hasCode = ['first', 'repair'].some((stage) =>
    existsSync(path.join(folder, stage, 'answers.json'))
  )
  const writes = []
  for (const [stage, sha] of Object.entries(versions)) {
    const groups = new Map()
    const stages = stage === 'base' ? ['base'] : ['base', stage]
    for (const item of behaviors.values()) {
      const { id, group } = item
      if (hasCode && !runs[id]?.[stage] && !hints[id]) {
        continue
      }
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
    evidenceIds[stage] = batches.flat().map((entry) => entry.id)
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
    evidenceIds,
    catalogIds,
    catalogCount: catalogIds.length,
    fingerprints: Object.fromEntries(writes.map(({ plan }) => [plan.stage, plan.fingerprint])),
    priorityOutsidePilot: checklist ? [...checklist.ids].filter((id) => !caseIds.has(id)) : null,
    missedByChecklist: checklist ? [...affected].filter((id) => !checklist.ids.has(id)) : null,
    priority: [...new Set([...(checklist?.ids ?? []), ...affected])]
  }
}

// Recheck the original per-operation receipts. A viewer summary or pilot list cannot
// substitute for an independent queue, even if it happens to have the same counts.
export function sourceReview(
  root,
  revision,
  versions,
  target,
  view,
  inventory,
  runs = {},
  results = {}
) {
  const source = {}
  if (!['first', 'repair'].some((stage) => existsSync(path.join(root, 'reviews', stage)))) {
    return source
  }
  const before =
    revision === versions.base
      ? view
      : catalogAt(versions.base, path.resolve(import.meta.dirname, '../../..'))
  const missing = []
  for (const row of before.behaviors.values()) {
    const now = view.behaviors.get(row.id)
    if (!now) {
      missing.push(row.id)
      continue
    }
    for (const { key } of requirements(row)) {
      const [, point, condition] = key.split('/')
      if (!point) {
        continue
      }
      const current = now.changes?.[point]
      // Splitting a point into conditions refines it. Dropping a named condition needs investigation.
      if (!current || (condition && !current.conditions?.[condition])) {
        missing.push(key)
      }
    }
  }
  for (const stage of ['first', 'repair']) {
    const folder = path.join(root, 'reviews', stage)
    if (!existsSync(folder)) {
      continue
    }
    assert(versions[stage] && versions.base !== versions[stage], '源码核对须指定不同的基线和候选')
    assert(/^[0-9a-f]{40}$/.test(target), '在版本文件中单独固定目标社区提交 target')
    const old = execFileSync('git', ['show', `${versions.base}:ref/upstream.md`], {
      cwd: import.meta.dirname,
      encoding: 'utf8'
    }).match(/^\| 源码锚点\s*\|\s*([a-f0-9]{40})\s*\|/m)?.[1]
    assert(old && old !== target, '须核对旧社区来源与不同的目标版本')
    const list = path.join(root, 'checklist.json')
    if (existsSync(list)) {
      const { anchors } = read(list)
      assert(anchors?.upstream === old && anchors.target === target, '同步清单的社区来源或目标不符')
    }
    const file = (name) => path.join(folder, `${name}.json`)
    const queue = inspectQueue('eval', revision, file('impact'), file('scope'), file('answers'))
    const { commits, fingerprint, outcomes, evidence, operations, unresolved } = queue
    assert.deepEqual(
      commits,
      [old, versions.base, target, versions[stage]],
      '源码核对与四方版本不符'
    )
    if (source.first) {
      assert.deepEqual(
        [...outcomes.existing].sort(),
        [...source.first.existing].sort(),
        '不得改变同步前既有缺口，请重核两轮'
      )
    }
    const outside = [...operations.map((t) => t.key), ...unresolved.map((r) => r.key)].filter((k) =>
      k.startsWith('extra/')
    )
    const blockers = []
    if (missing.length) {
      blockers.push('同步前的条件未还原到冻结矩阵')
    }
    if (!inventory?.total || inventory.missing.length) {
      blockers.push('增量未查完')
    }
    if (inventory?.findings.length) {
      blockers.push('增量有未登记或遗漏的行为')
    }
    if (outside.length) {
      blockers.push('矩阵外仍有未解决的操作')
    }
    if (outcomes.pending.length) {
      blockers.push('仍有未判条件')
    }
    const base = outcomes.kept.length + outcomes.lost.length
    if (!base) {
      blockers.push('无已证可用的基线条件')
    }
    // A script failure may be a fixture problem. It can challenge a claim, never supply it.
    const disputed = new Set()
    const knownLoss = new Set(outcomes.lost)
    const knownGap = new Set(outcomes.existing)
    for (const id of view.behaviors.keys()) {
      for (const phase of ['base', stage]) {
        const run = runs[id]?.[phase]
        const review = results[phase]?.[id]
        if (!run && !review) {
          continue
        }
        if (['脚本', '环境'].includes(review?.cause) && review.verdict !== '同步遗漏') {
          continue
        }
        const failed = new Set(run?.checks?.filter((c) => c.ok === false).map((c) => c.label))
        const regression = review?.verdict === '同步遗漏' || review?.cause === '新增回退'
        const gap = review?.cause === '既有缺口'
        const linked = new Set()
        for (const { key, checks } of review?.proof ?? []) {
          const failures = checks.filter((label) => failed.has(label))
          for (const label of failures) {
            linked.add(label)
          }
          if (failures.length) {
            if (!((gap && knownGap.has(key)) || (regression && knownLoss.has(key)))) {
              disputed.add(key)
            }
          } else if (
            !run?.invalid &&
            checks.every((label) => run?.checks?.some((c) => c.label === label && c.ok === true)) &&
            (phase === 'base' ? knownGap.has(key) : knownLoss.has(key))
          ) {
            disputed.add(key)
          }
        }
        if (
          (run?.invalid && failed.size) ||
          failed.size !== linked.size ||
          (!failed.size && (run?.status === '失败' || regression || gap))
        ) {
          disputed.add(id)
        }
      }
    }
    if (disputed.size) {
      blockers.push('实测或检视有反证，需复核')
    }
    source[stage] = {
      commits,
      fingerprint,
      ...outcomes,
      base,
      missing,
      outside,
      disputed: [...disputed],
      blockers,
      rate: blockers.length ? null : Math.round((1000 * outcomes.kept.length) / base) / 10,
      evidence
    }
  }
  return source
}

// Direct use has no case, Electron or report-template dependencies.
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [root, revision, versionsFile, flag, ...extra] = process.argv.slice(2)
  const freeze = flag === '--freeze'
  const sha = (value) => typeof value === 'string' && /^[a-f0-9]{40}$/.test(value)
  assert(
    root && sha(revision) && versionsFile && (!flag || freeze) && !extra.length,
    'review.mjs OUTPUT K VERSIONS.json [--freeze]'
  )
  assert(!existsSync(path.join(root, 'frozen.json')), '报告已冻结，请另开目录')
  const { target, ...versions } = read(versionsFile)
  const stages = ['base', 'first', 'repair']
  assert(
    sha(versions.base) && Object.entries(versions).every(([k, v]) => stages.includes(k) && sha(v)),
    '请核对版本文件'
  )
  const cwd = path.resolve(import.meta.dirname, '../../..')
  const view = catalogAt(revision, cwd)
  const tool = execFileSync('git', ['rev-parse', 'HEAD'], { cwd, encoding: 'utf8' }).trim()
  const checklist = readChecklist(root, versions.base, view.digest, view.behaviors)
  if (
    existsSync(path.join(root, 'matrix.html')) ||
    stages.some(
      (stage) =>
        existsSync(path.join(root, stage)) ||
        existsSync(path.join(root, 'reviews', `${stage}-results.json`))
    )
  ) {
    throw new Error('已有实测或检视，须使用完整报告，不能跳过反证')
  }
  // Stop before discovering cases, loading assets or generating another review plan.
  const inventory = readInventory(root, versions.base, [...view.behaviors.keys()], revision)
  const code = sourceReview(root, revision, versions, target, view, inventory)
  if (!Object.keys(code).length || ['first', 'repair'].some((s) => versions[s] && !code[s])) {
    throw new Error('缺少候选的独立源码核对材料')
  }
  const summary = {
    revision,
    tool,
    versions,
    target,
    inventory,
    code,
    codeOnly: true,
    missedByChecklist: checklist
      ? (inventory?.affected ?? []).filter((id) => !checklist.ids.has(id))
      : null,
    frozenAt: freeze ? new Date().toISOString() : null
  }
  writeFileSync(path.join(root, 'summary.json'), JSON.stringify(summary, null, 2))
  if (freeze) {
    seal(root, summary)
  }
  for (const [stage, row] of Object.entries(code)) {
    console.log(
      stage,
      '保留',
      row.kept.length,
      '回退',
      row.lost.length,
      '既有缺口',
      row.existing.length,
      '未核',
      row.pending.length,
      '源码保留率',
      row.rate ?? '未知',
      row.blockers
    )
  }
}
