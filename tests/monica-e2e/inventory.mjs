import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { catalog } from '../../.claude/skills/orca-sync/scripts/catalog.mjs'

const args = process.argv.slice(2)
assert(!args.length || (args.length === 1 && args[0] === '--write'), '只接受 --write 更新索引')
const { behaviors } = catalog()
const cli = createRequire(import.meta.url).resolve('@playwright/test/cli')
const discovery = JSON.parse(
  execFileSync(
    process.execPath,
    [cli, 'test', '--config', 'tests/monica-e2e/playwright.config.ts', '--list', '--reporter=json'],
    { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 }
  )
)
const cases = new Map()
function visit(suite) {
  for (const spec of suite.specs ?? []) {
    const match = /^(M\d{3,})-(\d{2,}) · (.+)$/.exec(spec.title)
    assert(match && behaviors.has(match[1]), `编号或矩阵来源无效 ${spec.title}`)
    const id = `${match[1]}-${match[2]}`
    assert(!cases.has(id), `用例重复 ${id}`)
    assert.equal(spec.tests.length, 1, `${id} 应只有一条用例`)
    const behavior = behaviors.get(match[1])
    assert(behavior.verified, `${id} 尚未核实修改点`)
    const { annotations } = spec.tests[0]
    const points = annotations.filter((a) => a.type === '修改点').map((a) => a.description)
    assert(points.length, `${id} 缺少修改点`)
    assert(new Set(points).size === points.length, `${id} 重复关联修改点`)
    for (const point of points) {
      assert(point?.startsWith(`${match[1]}/`), `${id} 修改点编号不符`)
      const key = point.slice(match[1].length + 1)
      assert(Object.hasOwn(behavior.changes, key), `${id} 修改点不存在 ${point}`)
      const change = behavior.changes[key]
      const rules = annotations.filter((a) => a.type === `判据/${point}`)
      assert.equal(rules.length, 1, `${id} 缺少唯一判据 ${point}`)
      assert.equal(
        rules[0].description,
        JSON.stringify([change.label, change.expected]),
        `${id} 判据与矩阵不一致 ${point}`
      )
    }
    const entry = { id, title: match[3], file: spec.file, points }
    for (const key of ['模块', '改动类型', '场景', '改动依据', '环境', '前提', '范围']) {
      const notes = annotations.filter((a) => a.type === key)
      assert(notes.length === 1 && notes[0].description?.trim(), `${id} 需填写唯一的${key}`)
      entry[key] = notes[0].description
    }
    assert(
      ['本机工作树', '本机终端', '双工作树终端', '双项目'].includes(entry.环境),
      `${id} 仅支持隔离的本地环境`
    )
    cases.set(id, entry)
  }
  suite.suites?.forEach(visit)
}
visit(discovery)
assert(cases.size, '未发现用例')
const index = new Map()
for (const { id, points } of cases.values()) {
  for (const point of points) {
    if (!index.has(point)) {
      index.set(point, [])
    }
    index.get(point).push(id)
  }
}
const entries = [...index.keys()].sort().map((point) => [point, index.get(point).sort()])
const target = 'ref/orca-customizations/case-index.js'
const content = `globalThis.monicaCaseIndex = JSON.parse(String.raw\`
${JSON.stringify(Object.fromEntries(entries), null, 2)}
\`)
`
if (args.includes('--write')) {
  writeFileSync(target, content)
} else {
  assert(
    readFileSync(target, 'utf8').replaceAll('\r\n', '\n') === content,
    '用例索引与发现结果不符，请运行 node tests/monica-e2e/inventory.mjs --write'
  )
}

const dir = '.bw/runtime/verification/monica-e2e'
mkdirSync(dir, { recursive: true })
writeFileSync(`${dir}/inventory.json`, JSON.stringify([...cases.values()], null, 2))
for (const c of cases.values()) {
  console.log(c.id, c.模块, c.改动类型, c.title, '·', c.环境, '·', c.file)
}
console.log('已发现', cases.size, '例，未启动真机。', `${dir}/inventory.json`)
