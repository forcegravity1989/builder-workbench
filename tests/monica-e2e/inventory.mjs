import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { catalog } from '../../.claude/skills/orca-sync/scripts/catalog.mjs'

import { caseIndexAt, snapshotIdentity, snapshotText } from './case-index.mjs'
import { matrixPage } from './matrix.mjs'
import { reviewCounts } from './review-counts.mjs'

const [mode, ...args] = process.argv.slice(2)
const selection = mode === '--review' ? args : []
assert(
  mode === '--review' ||
    (mode === '--counts' && [1, 2].includes(args.length)) ||
    (mode === '--snapshot' && args.length === 1) ||
    (mode === '--matrix' && (!args.length || (args.length === 1 && args[0] === '-'))) ||
    (!mode && !args.length),
  '用法 inventory.mjs [--matrix | --review [M039 ...] | --counts <PR基线提交> [清单文件] | --snapshot <文件>]'
)
const start = mode === '--snapshot' ? snapshotIdentity() : null
const view = catalog()
const { release, behaviors } = view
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
  const index = new Map()
  for (const [id, items] of Object.entries(checks)) {
    const changes = behaviors.get(id)?.changes
    assert(changes && Array.isArray(items) && items.length, `需核对复验行为 ${id}`)
    const titles = new Set()
    for (const item of items) {
      const { title, steps, setup, scope, existing } = item
      assert(!Object.hasOwn(item, 'points'), `${id} 复验要求须关联到操作`)
      assert(present(title) && !titles.has(title.trim()), `${id} 复验标题缺失或重复`)
      titles.add(title.trim())
      assert(
        present(setup) && present(scope) && Array.isArray(steps) && steps.length,
        `${id} 缺复验前提、步骤或范围`
      )
      const actions = new Set()
      let linked = false
      for (const [n, step] of steps.entries()) {
        const { action, expected, points = [] } = step
        const where = `${id}「${title}」第 ${n + 1} 步`
        assert(
          present(action) && present(expected) && !actions.has(action.trim()),
          `${where} 缺操作、预期或操作重复`
        )
        actions.add(action.trim())
        assert(
          Array.isArray(points) && new Set(points).size === points.length,
          `${where} 验收引用格式错误或重复`
        )
        for (const path of points) {
          const [key, condition, ...tail] = path.split('/')
          assert(
            !tail.length &&
              Object.hasOwn(changes, key) &&
              (changes[key].conditions
                ? present(condition) && Object.hasOwn(changes[key].conditions, condition)
                : condition === undefined),
            `${where} 复验引用失效或需指定条件 ${path}`
          )
          const tag = `${id}/${path}`
          if (!index.has(tag)) {
            index.set(tag, [])
          }
          index.get(tag).push(`复验 ${titles.size} 第 ${n + 1} 步`)
          linked = true
        }
      }
      assert(linked, `${id}「${title}」未关联任何复验步骤`)
      if (existing !== undefined) {
        assert(
          /^\.claude\/skills\/orca-sync-eval\/[\w-]+\.mjs$/.test(existing) &&
            readFileSync(existing, 'utf8').length,
          `${id} 复验来源失效`
        )
      }
    }
  }
  return index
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
const titles = new Set()
function visit(suite) {
  for (const spec of suite.specs ?? []) {
    const match = /^(M\d{3,})-(\d{2,}) · (.+)$/.exec(spec.title)
    assert(match && behaviors.has(match[1]), `编号或矩阵来源无效 ${spec.title}`)
    const id = `${match[1]}-${match[2]}`
    assert(!cases.has(id), `用例重复 ${id}`)
    assert.equal(spec.tests.length, 1, `${id} 应只有一条用例`)
    const title = match[3].trim()
    const titleKey = `${match[1]}/${title}`
    assert(title && !titles.has(titleKey), `${id} 缺标题或同一行为下标题重复`)
    titles.add(titleKey)
    const behavior = behaviors.get(match[1])
    assert(behavior.verified, `${id} 尚未核实修改点`)
    const { annotations } = spec.tests[0]
    const points = annotations.filter((a) => a.type === '修改点').map((a) => a.description)
    assert(points.length, `${id} 缺少修改点`)
    assert(new Set(points).size === points.length, `${id} 重复关联修改点`)
    assert(points[0]?.startsWith(`${match[1]}/`), `${id} 主修改点编号不符`)
    for (const point of points) {
      const [row, key, ...rest] = point.split('/')
      const owner = behaviors.get(row)
      assert(
        owner?.verified && key && !rest.length && Object.hasOwn(owner.changes, key),
        `${id} 修改点不存在或未核实 ${point}`
      )
      const change = owner.changes[key]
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
      const point = `${row}/${key}`
      const criteria = behaviors.get(row)?.changes[key]?.conditions
      assert(
        points.includes(point) &&
          (criteria
            ? path === [row, key, name].join('/') && name && Object.hasOwn(criteria, name)
            : path === point),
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
    for (const point of points) {
      if (!point.startsWith(`${match[1]}/`)) {
        assert(
          Object.keys(conditions).some((path) => path === point || path.startsWith(`${point}/`)),
          `${id} 跨行为关联必须指向具体验收步骤 ${point}`
        )
      }
    }
    const entry = { id, title, file: spec.file, points, conditions }
    for (const key of ['模块', '改动类型', '场景', '改动依据', '环境', '前提', '范围']) {
      const notes = annotations.filter((a) => a.type === key)
      assert(notes.length === 1 && notes[0].description?.trim(), `${id} 需填写唯一的${key}`)
      entry[key] = notes[0].description
    }
    assert(
      [
        '普通脚本',
        '本机工作树',
        '本机终端',
        '双工作树终端',
        '双项目',
        '本机双进程',
        '本机三进程',
        '自然到期',
        '本机重启'
      ].includes(entry.环境),
      `${id} 仅支持隔离的本地环境`
    )
    const plain = spec.file.replaceAll('\\', '/').startsWith('scripts/')
    assert.equal(plain, entry.环境 === '普通脚本', `${id} 文件位置与验证方式不符`)
    if (plain) {
      assert(
        points.every((p) => Object.keys(conditions).some((c) => c === p || c.startsWith(`${p}/`))),
        `${id} 普通脚本必须关联到具体验收条件`
      )
    }
    cases.set(id, entry)
  }
  suite.suites?.forEach(visit)
}
visit(discovery)
assert(cases.size, '未发现用例')
const plainIds = [...cases.values()].filter((c) => c.环境 === '普通脚本').map((c) => c.id)
const index = new Map()
for (const { id, points, conditions } of cases.values()) {
  for (const point of new Set([...points, ...Object.keys(conditions)])) {
    if (!index.has(point)) {
      index.set(point, [])
    }
    index.get(point).push(id)
  }
}
const entries = [...index.keys()].sort().map((point) => [point, index.get(point).sort()])
const bindings = Object.fromEntries(entries)
const dir = '.bw/runtime/verification/monica-e2e'
const focus = selection.length ? new Set(selection) : behaviors.keys()
const counts = { auto: 0, guided: 0, missing: 0 }
const byType = new Map()
let unreviewed = 0
for (const id of focus) {
  const row = behaviors.get(id)
  if (!row.verified) {
    unreviewed++
    continue
  }
  for (const [key, point] of Object.entries(row.changes ?? {})) {
    const bucket = byType.get(point.type) ?? { auto: 0, guided: 0, missing: 0 }
    byType.set(point.type, bucket)
    const tag = `${id}/${key}`
    const paths = point.conditions
      ? Object.keys(point.conditions).map((name) => `${tag}/${name}`)
      : [tag]
    for (const path of paths) {
      const kind = index.has(path) ? 'auto' : assisted.has(path) ? 'guided' : 'missing'
      counts[kind]++
      bucket[kind]++
    }
  }
}
if (args[0] !== '-') {
  console.log(
    `${selection.length ? '所选' : '全部'}已核实行为的验收要求 · 自动脚本 ${counts.auto} · 仅分步复验 ${counts.guided} · 待补 ${counts.missing}（登记情况，不含独立同步评测）`
  )
}
if (mode === '--snapshot') {
  assert.deepEqual(snapshotIdentity(), start, '发现用例期间版本已变化')
  const output = snapshotText(start, bindings)
  if (args[0] === '-') {
    process.stdout.write(output)
  } else {
    writeFileSync(args[0], output)
  }
} else if (mode === '--matrix') {
  const page = matrixPage(view, bindings, plainIds)
  if (args[0] === '-') {
    process.stdout.write(page)
  } else {
    mkdirSync(dir, { recursive: true })
    writeFileSync(`${dir}/matrix.html`, page)
    console.log(`${dir}/matrix.html`)
  }
} else if (mode === '--counts') {
  reviewCounts(caseIndexAt(args[0], args[1], bindings), bindings, behaviors)
} else if (mode === '--review') {
  const total = counts.auto + counts.guided + counts.missing
  console.log(
    `已核实的验收要求共 ${total} 条。未核实的行为 ${unreviewed} 项不计入分母。脚本关联不代表执行通过。`
  )
  for (const [type, { auto, guided, missing }] of byType) {
    console.log(
      `${type} · 有脚本 ${auto}/${auto + guided + missing} · 仅分步 ${guided} · 待补 ${missing}`
    )
  }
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
    const linked = [...cases.values()].filter((c) =>
      c.points.some((point) => point.startsWith(`${id}/`))
    )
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
        index
          .get(tag)
          ?.map((key) => {
            const actions = cases.get(key).conditions[tag]
            return actions ? [key, actions.join(' → ')].join(' · ') : key
          })
          .join('、') ??
          assisted.get(tag)?.join('、') ??
          '未关联专项用例'
      )
      for (const [symbol, reason] of Object.entries(point.dependencies ?? {})) {
        console.log('  依赖', symbol, reason)
      }
      for (const [name, label] of Object.entries(point.conditions ?? {})) {
        const path = `${tag}/${name}`
        const routes = (index.get(path) ?? []).map(
          (key) => `${key} · ${cases.get(key).conditions[path].join(' → ')}`
        )
        console.log(
          ' ',
          path,
          label,
          [...routes, ...(assisted.get(path) ?? [])].join('、') || '待补专项步骤'
        )
      }
    }
    for (const c of linked) {
      console.log(c.id, c.title, c.环境, `· cases/${c.file}`, '·', c.范围)
    }
  }
} else {
  mkdirSync(dir, { recursive: true })
  writeFileSync(`${dir}/inventory.json`, JSON.stringify([...cases.values()], null, 2))
  for (const c of cases.values()) {
    console.log(c.id, c.模块, c.改动类型, c.title, '·', c.环境, '·', c.file)
  }
}
if (args[0] !== '-') {
  console.log(
    '已发现',
    cases.size,
    '例，普通脚本',
    plainIds.length,
    '例，真机',
    cases.size - plainIds.length,
    '例。仅登记，未运行。',
    mode ? '' : `${dir}/inventory.json`
  )
}
