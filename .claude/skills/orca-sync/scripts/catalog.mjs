import assert from 'node:assert/strict'
import { freshId, recordId, hash, root } from '../../../../ref/orca-customizations/w.mjs'
import { filesAt, workingFiles, decode } from './sources.mjs'
import { decodeLegacy } from './legacy.mjs'
const types = new Set([
  'Orca 原生改造',
  'Orca 同步回归修复',
  'Orca 原生缺陷修复',
  'Monica 功能扩展',
  'Monica 独立新增'
])
const required = (v) => typeof v === 'string' && v.trim().length > 0

function validate(item, id, refs) {
  assert(required(item?.feature) && required(item?.intent), `缺少功能与意图 ${id}`)
  const points = item.changes
  assert(points && typeof points === 'object' && Object.keys(points).length, `未拆分修改点 ${id}`)
  for (const [key, p] of Object.entries(points)) {
    const tag = `${id}/${key}`
    assert(/^[a-zA-Z][a-zA-Z0-9-]*$/.test(key), `无效修改点编号 ${tag}`)
    for (const field of ['label', 'type', 'origin', 'expected', 'source', 'owner', 'exit']) {
      assert(required(p?.[field]), `缺少 ${tag} ${field}`)
    }
    assert(types.has(p.type) && ['Orca', 'Monica'].includes(p.owner), `未知类型或维护方 ${tag}`)
    assert(refs.includes(p.source), `修改点来源未登记 ${tag}`)
    for (const field of ['conditions', 'dependencies']) {
      if (!Object.hasOwn(p, field)) {
        continue
      }
      const map = p[field]
      assert(
        map && typeof map === 'object' && !Array.isArray(map) && Object.keys(map).length,
        `无效 ${tag} ${field}`
      )
      const values = new Set()
      for (const [name, value] of Object.entries(map)) {
        assert(required(value) && !values.has(value.trim()), `缺少或重复说明 ${tag}/${name}`)
        values.add(value.trim())
        assert(
          field === 'conditions' ? /^[a-zA-Z][a-zA-Z0-9-]*$/.test(name) : required(name),
          `无效键 ${tag}/${name}`
        )
      }
    }
  }
}

export function checkTransition(previous, behaviors, retire = []) {
  assert(previous.size, '未找到基线行为')
  const missing = []
  for (const [id, before] of previous) {
    const row = behaviors.get(id)
    if (!row) {
      missing.push(id)
      continue
    }
    for (const [key, point] of Object.entries(before.changes ?? {})) {
      if (!Object.hasOwn(row.changes ?? {}, key)) {
        missing.push(`${id}/${key}`)
        continue
      }
      for (const name of Object.keys(point.conditions ?? {})) {
        if (!Object.hasOwn(row.changes[key].conditions ?? {}, name)) {
          missing.push([id, key, name].join('/'))
        }
      }
    }
  }
  assert.deepEqual(
    [...retire].sort(),
    missing.sort(),
    '行为、修改点或验收条件移除清单不符。先向人说明影响并逐项确认，按矩阵维护说明复核。'
  )
  for (const row of behaviors.values()) {
    if (!previous.has(row.id)) {
      assert(freshId.test(row.id), `新增行为请使用 node ${root}w.mjs new 分配永久编号 ${row.id}`)
    }
    if (!row.verified) {
      assert.deepEqual(row, previous.get(row.id), `不得新增待梳理项、降级或更改未核实行 ${row.id}`)
    }
  }
}

function build({ release, since, paths, scenes, behaviors: records }) {
  assert(
    /^v\d+\.\d+\.\d+$/.test(release) && /^[a-f0-9]{40}$/.test(since),
    '缺少采用版本或增量核对起点'
  )
  assert(paths.size && records.size && scenes.size, '空索引或矩阵')
  const behaviors = new Map(),
    links = new Map()
  const checkScenes = (names, key, allowEmpty = false) => {
    assert(
      Array.isArray(names) &&
        (allowEmpty || names.length) &&
        new Set(names).size === names.length &&
        names.every((n) => scenes.has(n)),
      `场景引用缺失、重复或无效 ${key}`
    )
  }
  for (const [name, scene] of scenes) {
    assert(
      [name, scene.scope, scene.acceptance, scene.references].every(required),
      `缺少场景范围、复验入口或依据 ${name}`
    )
  }
  for (const [path, row] of paths) {
    assert(
      [
        path,
        row.comparison,
        row.status,
        row.evidence,
        row.category,
        row.source,
        row.journey,
        row.reason
      ].every(required),
      `路径记录缺列 ${path}`
    )
    checkScenes(
      row.scenes,
      path,
      row.category === 'older_upstream_object' && row.journey === '旧上游对象'
    )
    links.set(path, row.scenes)
  }
  for (const [id, row] of records) {
    const { group, title, action, environment, gap, sources, orca } = row
    assert(recordId.test(id) && [group, title].every(required), `行为编号或标题无效 ${id}`)
    assert(gap === '' || gap === '待恢复', `未知缺口标记 ${id}`)
    assert(
      Array.isArray(sources) &&
        sources.length &&
        sources.every((s) => typeof s === 'string' && /^(?:[1-9]\d{0,5}|[a-f0-9]{7,40})$/.test(s)),
      `来源不合法 ${id}`
    )
    checkScenes(row.scenes, id)
    assert(
      [group, title, action, environment, orca ?? '', ...row.scenes].every(
        (s) => typeof s === 'string' && !/[\t\r\n]/.test(s)
      ),
      `索引字段须为单行 ${id}`
    )
    const verified = Object.hasOwn(row, 'changes')
    if (verified) {
      assert([action, environment, orca].every(required), `缺操作、环境或 Orca 对照 ${id}`)
      validate(row, id, sources)
    } else {
      assert(!action && !environment && !orca, `待梳理项仅留索引 ${id}`)
    }
    const expected = Object.values(row.changes ?? {})
      .map((p) => p.expected)
      .join('；')
    behaviors.set(id, {
      ...row,
      verified,
      expected,
      ...(verified ? {} : { history: 'd0637de407a:ref/orca-customizations/behaviors.js' })
    })
  }
  const ordered = (map) => [...map].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  const digest = hash(
    JSON.stringify([release, since, ordered(records), ordered(scenes), ordered(paths)])
  )
  return { release, since, behaviors, links, scenes, paths, digest }
}

export function catalog(cwd = process.cwd()) {
  return build(decode(workingFiles(cwd)))
}

export function catalogAt(ref, cwd = process.cwd(), replacement) {
  const files = filesAt(ref, cwd, root.slice(0, -1))
  if (files.has(`${root}baseline.json`)) {
    return build(decode(files))
  }
  const data = build(decodeLegacy(files, replacement))
  // A frozen pre-split checklist uses the original byte order and normalized newlines.
  data.digest = hash(
    ['behaviors.js', 'README.md', 'paths.tsv']
      .map((name) =>
        files
          .get(root + name)
          .replace(/^\uFEFF/, '')
          .replaceAll('\r\n', '\n')
      )
      .join('')
  )
  return data
}

// No raw repository text is interpreted as executable JS in the offline report.
export function behaviorScript(view) {
  const display = Object.create(null),
    rows = []
  for (const b of view.behaviors.values()) {
    if (b.verified) {
      display[b.id] = { feature: b.feature, intent: b.intent, changes: b.changes }
    }
    rows.push(
      [
        b.id,
        b.group,
        b.title,
        b.action,
        '',
        b.environment,
        b.gap,
        b.sources.join(' '),
        b.scenes.join('；'),
        b.orca ?? ''
      ].join('\t')
    )
  }
  const json = (value) => JSON.stringify(JSON.stringify(value)).replaceAll('<', '\\u003c')
  return Object.entries({
    monicaOrcaBaseline: view.release,
    monicaBehaviorDisplay: display,
    monicaBehaviors: rows.join('\n')
  })
    .map(([key, value]) => `globalThis.${key} = JSON.parse(${json(value)})`)
    .join(';\n')
}
