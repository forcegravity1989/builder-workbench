import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'

// Count only point bindings. Each case also appears in the index under its conditions.
export function reviewCounts(base, target, entries, behaviors) {
  assert(/^[a-f0-9]{7,40}$/.test(base), '需要 PR 基线提交哈希')
  const text = execFileSync('git', ['show', `${base}:${target}`], { encoding: 'utf8' })
  const parts = text.trim().split(String.fromCharCode(96))
  assert(
    parts.length === 3 &&
      parts[0] === 'globalThis.monicaCaseIndex = JSON.parse(String.raw' &&
      parts[2] === ')',
    '基线用例索引格式不符'
  )
  const previous = JSON.parse(parts[1])
  const current = Object.fromEntries(entries)
  const ids = (obj) => new Set(Object.values(obj).flat())
  const before = ids(previous)
  const after = ids(current)
  const added = [...after].filter((id) => !before.has(id))
  const removed = [...before].filter((id) => !after.has(id))
  console.log(
    `专项用例 ${before.size} → ${after.size} · 新增 ${added.length} · 移除 ${removed.length}（共用只计一次）`
  )
  const points = new Set(
    [...Object.keys(previous), ...Object.keys(current)].filter((key) => key.split('/').length === 2)
  )
  const multiple = []
  const overlap = []
  for (const path of new Set([...Object.keys(previous), ...Object.keys(current)])) {
    const old = previous[path] ?? []
    const next = current[path] ?? []
    const plus = next.filter((id) => !old.includes(id))
    const minus = old.filter((id) => !next.includes(id))
    if (!plus.length && !minus.length) {
      continue
    }
    if (points.has(path)) {
      const reasons = plus.map((id) => (before.has(id) ? '转入 ' : '新增 ') + id)
      reasons.push(...minus.map((id) => (after.has(id) ? '转出 ' : '移除 ') + id))
      console.log(path, `${old.length} → ${next.length}`, reasons.join('、'))
      if (plus.length && next.length > 1) {
        multiple.push(path)
      }
    } else {
      if ([...plus, ...minus].some((id) => before.has(id) && after.has(id))) {
        console.log('条件关联变化', path, old.join(' '), '→', next.join(' '))
      }
      if (plus.length && next.length > 1) {
        overlap.push(path)
      }
    }
  }
  for (const [label, paths] of [
    ['需复核单跑理由', multiple],
    ['同一细分条件增加重叠', overlap]
  ]) {
    console.log(label, paths.length)
    for (const path of paths) {
      console.log(' ', path, current[path].join(' '))
    }
  }
  const missing = []
  const partial = []
  let count = 0
  for (const [id, row] of behaviors) {
    for (const [key, point] of Object.entries(row.changes ?? {})) {
      if (!point.type.startsWith('Orca ')) {
        continue
      }
      count++
      const tag = `${id}/${key}`
      const paths = point.conditions
        ? Object.keys(point.conditions).map((name) => `${tag}/${name}`)
        : [tag]
      if (!paths.some((path) => current[path]?.length)) {
        missing.push(tag)
      } else if (!paths.every((path) => current[path]?.length)) {
        partial.push(tag)
      }
    }
  }
  console.log(
    `已梳理的 Orca 修改点 ${count} · 有专项步骤 ${count - missing.length} · 未关联专项步骤 ${missing.length}`,
    missing.join(' ')
  )
  console.log(`仅关联部分条件 ${partial.length}`, partial.join(' '))
  console.log('仅检查登记。独立评测、核心操作是否验到及真机结果须另核。')
}
