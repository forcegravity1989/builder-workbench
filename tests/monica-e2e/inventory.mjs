import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { catalog } from '../../.claude/skills/orca-sync/scripts/catalog.mjs'

const [mode, ...selection] = process.argv.slice(2)
assert(
  mode === '--review' || ((!mode || mode === '--write') && !selection.length),
  '用法 inventory.mjs [--write | --review [M039 ...]]'
)
const { release, behaviors } = catalog()
for (const id of selection) {
  assert(behaviors.has(id), `未知行为 ${id}`)
}
function validateAssisted(behaviors) {
  const source = readFileSync('tests/monica-e2e/cases/sharing/assisted.js', 'utf8')
    .trim()
    .replaceAll('\r', '')
  const tick = String.fromCharCode(96)
  const parts = source.split(tick)
  assert(
    parts.length === 3 &&
      parts[0] === 'globalThis.monicaSharingChecks = JSON.parse(String.raw' &&
      parts[2] === ')' &&
      !parts[1].includes('$' + '{'),
    '需要静态的共享主机复验步骤'
  )
  const checks = JSON.parse(parts[1])
  const present = (s) => typeof s === 'string' && s.trim().length > 0
  for (const [id, items] of Object.entries(checks)) {
    const changes = behaviors.get(id)?.changes
    assert(changes && Array.isArray(items) && items.length, `需核对复验行为 ${id}`)
    for (const { points, steps, setup, scope, existing } of items) {
      assert(
        present(setup) &&
          present(scope) &&
          Array.isArray(steps) &&
          steps.length &&
          steps.every((s) => present(s.action) && present(s.expected)),
        `${id} 缺复验前提、步骤、预期或范围`
      )
      assert(
        Array.isArray(points) && points.length && new Set(points).size === points.length,
        `${id} 缺少或重复关联`
      )
      for (const path of points) {
        const [key, condition, ...tail] = path.split('/')
        assert(
          !tail.length &&
            Object.hasOwn(changes, key) &&
            (condition === undefined || Object.hasOwn(changes[key].conditions ?? {}, condition)),
          `${id} 复验引用失效 ${path}`
        )
      }
      if (existing !== undefined) {
        assert(
          /^\.claude\/skills\/orca-sync-eval\/[\w-]+\.mjs$/.test(existing) &&
            readFileSync(existing, 'utf8').length,
          `${id} 复验来源失效`
        )
      }
    }
  }
  return checks
}
const assisted = validateAssisted(behaviors)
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
        JSON.stringify([change.label, change.expected, change.conditions ?? {}]),
        `${id} 判据与矩阵不一致 ${point}`
      )
    }
    const conditions = {}
    for (const { type, description } of annotations) {
      if (!type.startsWith('验收条件/')) {
        continue
      }
      const path = type.slice('验收条件/'.length)
      const [row, key, name] = path.split('/')
      assert(
        path === [row, key, name].join('/') &&
          name &&
          points.includes(`${row}/${key}`) &&
          Object.hasOwn(behavior.changes[key].conditions ?? {}, name),
        `${id} 验收条件不存在 ${path}`
      )
      const steps = JSON.parse(description)
      assert(
        !Object.hasOwn(conditions, path) &&
          Array.isArray(steps) &&
          steps.length &&
          new Set(steps).size === steps.length &&
          steps.every((step) => typeof step === 'string' && step.trim()),
        `${id} 重复或缺少操作 ${path}`
      )
      conditions[path] = steps
    }
    const entry = { id, title: match[3], file: spec.file, points, conditions }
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
for (const { id, points, conditions } of cases.values()) {
  for (const point of [...points, ...Object.keys(conditions)]) {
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
if (mode === '--write') {
  writeFileSync(target, content)
} else {
  assert(
    readFileSync(target, 'utf8').replaceAll('\r\n', '\n') === content,
    '用例索引与发现结果不符，请运行 node tests/monica-e2e/inventory.mjs --write'
  )
}

const dir = '.bw/runtime/verification/monica-e2e'
if (mode === '--review') {
  const { cases: sync } = await import('../../.claude/skills/orca-sync-eval/cases.mjs')
  const folder = '.claude/skills/orca-sync-eval'
  const scripts = readdirSync(folder)
    .filter((name) => name.endsWith('.mjs'))
    .map((name) => ({
      name,
      ids: new Set(readFileSync(`${folder}/${name}`, 'utf8').match(/\bM\d{3,}\b/g))
    }))
  console.log(`采用 Orca ${release}。以下为登记范围，须读两边操作和断言，不能按编号判为等效。`)
  for (const id of selection.length ? new Set(selection) : behaviors.keys()) {
    const row = behaviors.get(id)
    const linked = [...cases.values()].filter((c) => c.id.startsWith(`${id}-`))
    console.log(
      '\n',
      id,
      row.title,
      '来源',
      row.sources.join(' '),
      '· 同步评测',
      Object.hasOwn(sync, id) ? '.claude/skills/orca-sync-eval/cases.mjs' : '未按此编号注册'
    )
    const matches = scripts.filter((s) => s.ids.has(id)).map((s) => s.name)
    if (matches.length) {
      console.log('提到该编号的评测文件', matches.join(' '))
    }
    console.log(row.verified ? row.orca : '待核实，先查历史和现行入口')
    for (const [key, point] of Object.entries(row.changes ?? {})) {
      const tag = `${id}/${key}`
      console.log(
        tag,
        point.expected,
        '· 退出条件',
        point.exit,
        '·',
        index.get(tag)?.join(' ') ?? '未关联专项用例'
      )
      for (const [symbol, reason] of Object.entries(point.dependencies ?? {})) {
        console.log('  依赖', symbol, reason)
      }
      for (const [name, label] of Object.entries(point.conditions ?? {})) {
        const path = `${tag}/${name}`
        const routes = (index.get(path) ?? []).map(
          (key) => `${key} · ${cases.get(key).conditions[path].join(' → ')}`
        )
        console.log(' ', path, label, routes.join('、') || '未关联专项步骤')
      }
    }
    for (const item of assisted[id] ?? []) {
      console.log('单独复验', item.points.join('、'), item.setup, item.scope)
    }
    for (const c of linked) {
      console.log(c.id, c.title, `· cases/${c.file}`, '·', c.范围)
    }
  }
} else {
  mkdirSync(dir, { recursive: true })
  writeFileSync(`${dir}/inventory.json`, JSON.stringify([...cases.values()], null, 2))
  for (const c of cases.values()) {
    console.log(c.id, c.模块, c.改动类型, c.title, '·', c.环境, '·', c.file)
  }
}
console.log(
  '已发现',
  cases.size,
  '例，未启动真机。',
  mode === '--review' ? '' : `${dir}/inventory.json`
)
