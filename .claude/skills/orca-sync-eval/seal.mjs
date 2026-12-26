import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

function digest(root, file) {
  return createHash('sha256')
    .update(readFileSync(path.join(root, file)))
    .digest('hex')
}
function manifest(root, data) {
  const files = ['summary.json', 'matrix.html', 'styles.css', 'tokens.css', 'behaviors.js']
  for (const [id, row] of Object.entries(data.runs)) {
    for (const stage of ['base', 'first', 'repair']) {
      const run = row[stage]
      if (!run) {
        continue
      }
      const dir = `${stage}/${id}/`
      files.push(`${dir}result.json`)
      for (const shot of run.shots) {
        assert.equal(digest(root, dir + shot.file), shot.digest, '冻结前后截图发生变化')
        files.push(dir + shot.file)
      }
      if (run.events?.some((e) => e.label === '监督重启与独立清理' && e.actual.digest)) {
        files.push(`${stage}/M084-launcher/supervision.json`)
      }
    }
  }
  return {
    frozenAt: data.frozenAt,
    files: Object.fromEntries(files.map((f) => [f, digest(root, f)]))
  }
}
export function seal(root, data) {
  writeFileSync(path.join(root, 'frozen.json'), JSON.stringify(manifest(root, data), null, 2), {
    flag: 'wx'
  })
}

const read = (file) => JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))

export function readFrozen(root) {
  const frozen = read(path.join(root, 'frozen.json'))
  assert.equal(frozen.files['summary.json'], digest(root, 'summary.json'), '冻结后摘要已变')
  const data = read(path.join(root, 'summary.json'))
  assert.deepEqual(manifest(root, data), frozen, '冻结后报告或证据已变')
  return { data, frozen }
}

// Human findings are preserved separately. Never recalculate the pre-handoff verdict from them.
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [, , root, input] = process.argv
  const { data, frozen } = readFrozen(root)
  if (input) {
    const { sha, items } = read(input)
    const stage = data.versions.repair ? 'repair' : 'first'
    assert(sha && sha === data.versions[stage] && Array.isArray(items), '反馈须对应本轮最后候选版')
    const counted = new Set()
    const findings = items.map(({ id, reason, evidence, type }) => {
      assert(
        data.reviews.catalogIds.includes(id) && !counted.has(id),
        '每个行为汇总一次，矩阵外发现另附说明'
      )
      counted.add(id)
      assert(
        [reason, evidence].every((s) => typeof s === 'string' && s.trim()),
        '缺少人工复现与证据'
      )
      const before = data.assessments[stage].byId[id]
      const review = data.reviews.results[stage]?.[id]
      const flagged = review?.verdict === '同步遗漏' || before === '整项失败'
      const category =
        type === '误报复核'
          ? '误报复核'
          : type === '另有遗漏'
            ? '评测漏检'
            : flagged
              ? '已报风险'
              : before === '待人工'
                ? '待验确认'
                : ['整项通过', '仅源码未见遗漏'].includes(before)
                  ? '评测漏检'
                  : '未覆盖发现'
      return { id, before, category, reason, evidence }
    })
    const feedback = { sha, report: frozen.files['summary.json'], findings }
    writeFileSync(path.join(root, 'feedback.json'), JSON.stringify(feedback, null, 2), {
      flag: 'wx'
    })
    console.log(findings.map(({ id, category }) => [id, category]))
  } else {
    console.log('冻结报告摘要一致')
  }
}
