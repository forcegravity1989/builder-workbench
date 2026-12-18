import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { readFrozen } from './seal.mjs'

const [, , root, input] = process.argv
const { data, frozen } = readFrozen(root)
const stage = data.versions.repair ? 'repair' : 'first'
const { candidate, report, items } = JSON.parse(readFileSync(input, 'utf8').replace(/^\uFEFF/, ''))
assert.match(candidate, /^[a-f0-9]{40}$/)
assert.equal(candidate, data.versions[stage], '候选版本不符')
assert.equal(report, frozen.files['summary.json'], '冻结轮次不符')

const ids = data.reviews.catalogIds
const remaining = new Set(ids)
assert(
  Array.isArray(items) && ids.length > 0 && remaining.size === ids.length,
  '需要完整目录与逐项评审'
)
const manual = new Set(data.assessments[stage].manual)
const details = items.map(({ id, result, reason, evidence, category }) => {
  assert(remaining.delete(id), `编号重复或不在目录中：${id}`)
  assert(['通过', '不通过'].includes(result), `${id} 须明确通过或不通过`)
  for (const field of [reason, evidence]) {
    assert(typeof field === 'string' && field.trim(), `${id} 缺理由或证据`)
  }
  if (result === '不通过') {
    assert(typeof category === 'string' && category.trim(), `${id} 缺不通过分类`)
  } else {
    assert(category === undefined, `${id} 通过项不能带失败分类`)
  }
  return { id, result, category: category?.trim(), reason, evidence, manual: manual.has(id) }
})
assert(!remaining.size, `缺少评审：${[...remaining].join('、')}`)

function tally(rows) {
  const total = rows.length
  const passed = rows.filter((row) => row.result === '通过').length
  return { total, passed, failed: total - passed }
}
const overall = tally(details)
const subset = tally(details.filter((row) => row.manual))
const failures = details.filter((row) => row.result === '不通过')
const groups = Object.groupBy(failures, (row) => row.category)
const rate = `${((100 * overall.passed) / overall.total).toFixed(2)}%`
const summary = {
  candidate,
  report,
  ...overall,
  rate,
  manual: subset,
  counts: Object.fromEntries(Object.entries(groups).map(([key, rows]) => [key, rows.length])),
  items: details
}
writeFileSync(path.join(root, 'verdict.json'), JSON.stringify(summary, null, 2), { flag: 'wx' })
console.log('综合评审（非整项实测保留率）', candidate)
console.log(
  `共 ${overall.total} 项，通过 ${overall.passed}，不通过 ${overall.failed}，通过率 ${rate}`
)
console.log(`其中原待人工 ${subset.total} 项，通过 ${subset.passed}，不通过 ${subset.failed}`)
for (const [category, rows] of Object.entries(groups)) {
  console.log(category, rows.length, rows.map((row) => row.id).join('、'))
}
