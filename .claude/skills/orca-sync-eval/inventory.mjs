import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const fullSha = (value) => typeof value === 'string' && /^[a-f0-9]{40}$/.test(value)
const text = (value) => typeof value === 'string' && value.trim().length > 0
const digest = (data) => createHash('sha256').update(JSON.stringify(data)).digest('hex')
const read = (file) => JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))

function inventoryPlan(since, base) {
  assert(fullSha(since) && fullSha(base), '请给出上次同步合入提交与本轮基线的完整 SHA')
  // The previous merge may have landed after the last reviewed main commit.
  // Recover that boundary from the merge itself, never the candidate checklist.
  const file = 'ref/orca-customizations/baseline.json'
  const git = (...args) => execFileSync('git', args, { cwd: import.meta.dirname, encoding: 'utf8' })
  const anchor = git('ls-tree', '--full-tree', since, '--', file).trim()
    ? JSON.parse(git('show', `${since}:${file}`)).since
    : git('show', `${since}:ref/orca-customizations/README.md`).match(
        /^增量核对起点：`([0-9a-f]{40})`/m
      )?.[1]
  assert(fullSha(anchor) && anchor !== since, '上次合入缺少独立的核对终点，先还原历史')
  // Walk the integration history, including unlabelled commits. Compare each
  // merge to its first parent so conflict resolutions are part of the diff.
  const log = execFileSync(
    'git',
    [
      'log',
      '--first-parent',
      '--reverse',
      '--diff-merges=first-parent',
      '--no-renames',
      '--no-ext-diff',
      '--no-textconv',
      '--numstat',
      '-z',
      '--format=commit %H %P%x00%s',
      `${anchor}..${base}`,
      '--'
    ],
    { cwd: import.meta.dirname, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }
  )
  const entries = []
  const records = log.split('\0')
  let last = anchor
  let merged = false
  for (let i = 0; i < records.length; i++) {
    const record = records[i]
    if (!record) {
      continue
    }
    if (record.startsWith('commit ')) {
      const [, commit, parent, ...others] = record.split(' ')
      assert.equal(parent, last, '第一父链中断，请核实上次同步合入点与 Git 历史完整性')
      const subject = records[++i]
      const pr =
        subject.match(/^Merge pull request #(\d+)\b/)?.[1] ?? subject.match(/\(#(\d+)\)$/)?.[1]
      entries.push({
        commit,
        segment: commit === since ? 'integration' : merged ? 'after' : 'before',
        parent,
        subject,
        merge: others.length > 0,
        prHint: pr ?? null,
        paths: [],
        lines: 0
      })
      if (commit === since) {
        merged = true
      }
      last = commit
    } else {
      const change = record.match(/^\n?(\d+|-)\t(\d+|-)\t([\s\S]+)$/)
      assert(change && entries.length, '无法解析 Git 文件明细，停止生成增量计划')
      const entry = entries.at(-1)
      entry.paths.push(change[3])
      entry.lines += (Number(change[1]) || 0) + (Number(change[2]) || 0)
    }
  }
  assert(merged && last === base, '核对终点、上次同步合入点与本轮基线必须在连续第一父链上')

  const batches = []
  let size = 0
  for (const entry of entries) {
    const weight =
      entry.paths.length >= 50 || entry.lines >= 2000
        ? 8
        : entry.paths.length >= 15 || entry.lines >= 500
          ? 4
          : 1
    if (!size || size + weight > 8) {
      batches.push([])
      size = 0
    }
    batches.at(-1).push(entry)
    size += weight
  }
  const plan = { anchor, since, base, batches }
  return { ...plan, fingerprint: digest(plan) }
}

function locations(root) {
  const folder = path.join(root, 'reviews')
  return {
    folder,
    plan: path.join(folder, 'inventory-plan.json'),
    results: path.join(folder, 'inventory-results.json')
  }
}

export function readInventory(root, base, catalogIds, revision) {
  const files = locations(root)
  if (!existsSync(files.plan)) {
    assert(!existsSync(files.results), '缺少原始增量计划')
    return null
  }
  const plan = read(files.plan)
  assert.equal(
    digest(plan),
    digest(inventoryPlan(plan.since, base)),
    '增量计划或基线已变化，请另开一轮'
  )
  const entries = plan.batches.flat()
  const pending = new Map(entries.map((entry) => [entry.commit, entry]))
  const affected = new Set()
  const findings = []
  const hasResults = existsSync(files.results)
  const results = hasResults ? read(files.results) : null
  if (hasResults) {
    assert.equal(results.fingerprint, plan.fingerprint, '增量检视结果与计划不符')
    assert(fullSha(revision) && Array.isArray(catalogIds), '增量核对需要冻结矩阵及编号')
    assert.equal(results.catalog, revision, '增量映射使用了另一版矩阵，请重新核对编号')
    assert(Array.isArray(results.items), '缺少逐提交核对结果')
    for (const { commit, reason, evidence, changes } of results.items) {
      const entry = pending.get(commit)
      assert(entry && pending.delete(commit), `增量检视包含重复或计划外提交 ${commit}`)
      const sources = entry.paths.length ? entry.paths : [commit]
      assert(
        text(reason) && text(evidence) && sources.some((file) => evidence.includes(file)),
        `需说明理由，并在证据中引用本次变更路径（空提交引用完整 SHA） ${commit}`
      )
      assert(Array.isArray(changes), `缺少行为明细 ${commit}`)
      for (const { behavior, id, gap } of changes) {
        assert(text(behavior), `缺少独立提取的行为描述 ${commit}`)
        if (id !== undefined) {
          assert(
            typeof id === 'string' && /^M\d{3,}$/.test(id) && catalogIds.includes(id),
            `未知行为编号，未登记时请省略 id 并描述缺口 ${commit}`
          )
          affected.add(id)
        }
        if (id === undefined || gap !== undefined) {
          assert(text(gap), `请说明未登记或未覆盖的内容 ${commit}`)
          findings.push({ commit, id, reason: `${behavior} · ${gap}`, evidence })
        }
      }
    }
  }
  return {
    since: plan.since,
    base,
    fingerprint: plan.fingerprint,
    digest: digest(results),
    total: entries.length,
    reviewed: entries.length - pending.size,
    missing: [...pending.keys()],
    findings,
    affected: [...affected]
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [root, since, base, ...extra] = process.argv.slice(2)
  assert(
    root && since && base && !extra.length,
    '用法：node inventory.mjs OUTPUT SINCE_SHA BASE_SHA'
  )
  assert(!existsSync(path.join(root, 'frozen.json')), '评测已冻结，请使用新目录')
  const files = locations(root)
  const plan = inventoryPlan(since, base)
  mkdirSync(files.folder, { recursive: true })
  if (existsSync(files.plan)) {
    assert.equal(digest(read(files.plan)), digest(plan), '已有不同增量计划，请另开一轮')
  } else {
    assert(!existsSync(files.results), '缺少原始增量计划，请保留旧结果另开一轮')
    writeFileSync(files.plan, JSON.stringify(plan, null, 2), { flag: 'wx' })
  }
  console.log(files.plan, plan.batches.length, '批', plan.batches.flat().length, '笔')
}
