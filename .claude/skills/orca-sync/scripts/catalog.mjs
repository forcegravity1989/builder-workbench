import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'

const folder = 'ref/orca-customizations/'
const types = new Set([
  'Orca 原生改造',
  'Orca 同步回归修复',
  'Orca 原生缺陷修复',
  'Monica 功能扩展',
  'Monica 独立新增'
])
const required = (v) => typeof v === 'string' && v.trim().length > 0

// Never execute code from a matrix revision supplied by another worktree.
function details(data) {
  const json = data.match(
    /^globalThis\.monicaBehaviorDisplay = JSON\.parse\(String\.raw`\n([\s\S]*?)\n`\)$/m
  )?.[1]
  assert(json && !json.includes('${') && !json.includes('`'), '矩阵修改点必须使用静态 JSON')
  const display = JSON.parse(json)
  // Canonical round-trip catches duplicate keys silently overwritten by JSON.parse.
  assert(JSON.stringify(display, null, 2) === json, '修改点 JSON 必须唯一，使用两空格缩进')
  assert(display && typeof display === 'object' && !Array.isArray(display), '修改点索引格式无效')
  return display
}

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

// Concurrent merges can assign one ID to two unrelated behaviors on the base branch.
// A repair may only renumber them: match the entire row and canonical detail block,
// since their order in the two sections need not coincide. Never relax catalog().
function reconcileBaseIds(previous, behaviors) {
  const lines = previous.split('\n').filter((line) => /^M\d+\t/.test(line))
  const ids = new Set()
  const collisions = new Set()
  for (const line of lines) {
    const id = line.split('\t', 1)[0]
    if (ids.has(id)) {
      collisions.add(id)
    }
    ids.add(id)
  }
  for (const id of collisions) {
    const assigned = new Set()
    const matchedDetails = new Set()
    for (const line of lines.filter((value) => value.startsWith(`${id}\t`))) {
      const matches = [...behaviors.values()].filter(
        (row) =>
          row.verified &&
          [
            id,
            row.group,
            row.title,
            row.action,
            '',
            row.environment,
            row.gap,
            row.sources.join(' '),
            row.scenes.join('；'),
            row.orca
          ].join('\t') === line
      )
      assert(matches.length === 1, `基线重号 ${id} 的每条行为必须原样保留且唯一`)
      const { id: next, feature, intent, changes } = matches[0]
      assert(!assigned.has(next) && (next === id || !ids.has(next)), `重号映射冲突 ${id} → ${next}`)
      assigned.add(next)
      ids.add(next)
      const entry = (key) =>
        JSON.stringify({ [key]: { feature, intent, changes } }, null, 2).slice(2, -2)
      const before = entry(id)
      assert(
        !matchedDetails.has(before) && previous.split(before).length === 2,
        `基线重号 ${id} 的修改点必须原样保留且唯一`
      )
      matchedDetails.add(before)
      previous = previous.replace(before, () => entry(next))
      previous = previous.replace(line, () => `${next}${line.slice(id.length)}`)
    }
    assert(assigned.has(id), `必须保留原行为编号 ${id}`)
  }
  return previous
}

export function checkTransition(previous, behaviors, retire = []) {
  previous = reconcileBaseIds(previous.replaceAll('\r', ''), behaviors)
  const old = new Map(
    previous
      .split('\n')
      .filter((line) => /^M\d+\t/.test(line))
      .map((line) => {
        const row = line.split('\t')
        return [row[0], row]
      })
  )
  assert(old.size, '未找到基线行为')
  const verified = previous.includes('monicaBehaviorDisplay = JSON.parse(') ? details(previous) : {}
  const missing = []
  for (const id of old.keys()) {
    if (!behaviors.has(id)) {
      missing.push(id)
      continue
    }
    for (const key of Object.keys(verified[id]?.changes ?? {})) {
      if (!Object.hasOwn(behaviors.get(id).changes ?? {}, key)) {
        missing.push(`${id}/${key}`)
        continue
      }
      const current = behaviors.get(id).changes[key].conditions ?? {}
      for (const name of Object.keys(verified[id].changes[key].conditions ?? {})) {
        if (!Object.hasOwn(current, name)) {
          missing.push(`${id}/${key}/${name}`)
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
    if (row.verified) {
      continue
    }
    const before = old.get(row.id)
    assert(before && !verified[row.id], `不得新增待梳理项或降级 ${row.id}`)
    assert.deepEqual(
      [row.group, row.title, row.gap, row.sources.join(' '), row.scenes.join('；')],
      [before[1], before[2], before[6], before[7], before[8]],
      `改动历史行需先核实 ${row.id}`
    )
  }
}

export function catalog(load = (path) => readFileSync(path, 'utf8')) {
  const hash = createHash('sha256')
  function read(name) {
    const text = load(folder + name)
      .replace(/^\uFEFF/, '')
      .replaceAll('\r\n', '\n')
    hash.update(text)
    return text
  }
  const data = read('behaviors.js')
  const index = read('README.md')
  const paths = read('paths.tsv')
  const release = data.match(/^globalThis\.monicaOrcaBaseline = '(v[\d.]+)'$/m)?.[1]
  const body = data.match(/^globalThis\.monicaBehaviors = `\n([^`]+)\n`\s*$/m)?.[1]
  assert(
    release && body && !body.includes('${') && !body.includes('\\'),
    '矩阵必须使用原样文本行，不支持插值或转义'
  )
  const display = details(data)
  const scenes = new Set(
    index
      .split('\n')
      .filter((line) => line.startsWith('|'))
      .slice(2)
      .map((line) => line.split('|')[1].trim())
  )
  const behaviors = new Map()
  for (const line of body.split('\n')) {
    const fields = line.split('\t')
    const [id, group, title, action, reserved, environment, gap, sources, scene, orca] = fields
    assert(
      fields.length === (Object.hasOwn(display, id) ? 10 : 9) &&
        !reserved &&
        [group, title, sources, scene].every(required),
      `矩阵缺列或内容为空 ${id}`
    )
    assert(/^M\d{3,}$/.test(id) && !behaviors.has(id), `编号重复或无效 ${id}`)
    assert(!gap || gap === '待恢复', `未知缺口标记 ${id}`)
    const refs = sources.split(' ')
    assert(
      refs.every((ref) => /^(?:[1-9]\d{0,5}|[a-f0-9]{7,40})$/.test(ref)),
      `来源不合法 ${id}`
    )
    const links = scene.split('；')
    assert(
      links.every((name) => scenes.has(name)),
      `矩阵引用不存在的场景 ${id}`
    )
    const item = display[id]
    const verified = Object.hasOwn(display, id)
    if (verified) {
      assert([action, environment, orca].every(required), `缺操作、环境或 Orca 对照 ${id}`)
      validate(item, id, refs)
    } else {
      assert(!action && !environment && !orca, `待梳理项仅留索引 ${id}`)
    }
    behaviors.set(id, {
      verified,
      ...(verified
        ? { feature: item.feature, intent: item.intent, changes: item.changes, orca }
        : { history: 'd0637de407a:ref/orca-customizations/behaviors.js' }),
      id,
      group,
      title,
      action,
      expected: verified
        ? Object.values(item.changes)
            .map((point) => point.expected)
            .join('；')
        : '',
      environment,
      gap,
      sources: refs,
      scenes: links
    })
  }
  for (const id of Object.keys(display)) {
    assert(behaviors.has(id), `修改点无对应行为 ${id}`)
  }
  const links = new Map()
  for (const line of paths.trimEnd().split('\n').slice(1)) {
    const fields = line.split('\t')
    const [path, scene] = fields
    assert(fields.length === 9 && path && !links.has(path), `索引重复或缺列 ${path}`)
    const names = scene ? scene.split(/\s*[；·]\s*/) : []
    assert(
      names.length || (fields[5] === 'older_upstream_object' && fields[7] === '旧上游对象'),
      `缺少场景 ${path}`
    )
    assert(
      names.every((name) => scenes.has(name)),
      `索引引用不存在的场景 ${path}`
    )
    links.set(path, names)
  }
  assert(links.size && behaviors.size, '空索引或矩阵')
  return { release, behaviors, links, digest: hash.digest('hex') }
}
