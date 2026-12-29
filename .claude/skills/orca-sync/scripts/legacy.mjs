import assert from 'node:assert/strict'
import { root } from '../../../../ref/orca-customizations/w.mjs'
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

// Read-only bridge for comparisons to commits made before the directory split.
export function decodeLegacy(files, replacement) {
  const read = (name) =>
    files
      .get(root + name)
      .replace(/^\uFEFF/, '')
      .replaceAll('\r\n', '\n')
  let raw = read('behaviors.js')
  if (replacement) {
    raw = reconcileBaseIds(raw, replacement)
  }
  const display = details(raw)
  const release = raw.match(/^globalThis\.monicaOrcaBaseline = '(v[\d.]+)'$/m)?.[1]
  const since = read('README.md').match(/^增量核对起点：\x60([0-9a-f]{40})\x60/m)?.[1]
  const scenes = new Map(),
    paths = new Map(),
    behaviors = new Map()
  const refs = new Map(
    [...read('README.md').matchAll(/^\[([^\]]+)\]: (.+)$/gm)].map(([, label, url]) => [label, url])
  )
  for (const line of read('README.md')
    .split('\n')
    .filter((s) => s.startsWith('|'))
    .slice(2)) {
    const [name, scope, acceptance, references] = line
      .split('|')
      .slice(1, -1)
      .map((s) => s.trim())
    assert(!scenes.has(name), `旧场景重名 ${name}`)
    const resolved = references.replace(/\[([^\]]+)\](?!\()/g, (label, key) =>
      refs.has(key) ? `${label}(${refs.get(key)})` : label
    )
    scenes.set(name, { name, scope, acceptance, references: resolved })
  }
  for (const line of read('paths.tsv').trimEnd().split('\n').slice(1)) {
    const [path, scene, comparison, status, evidence, category, source, journey, reason, ...extra] =
      line.split('\t')
    assert(!paths.has(path) && !extra.length, `旧路径重复或缺列 ${path}`)
    paths.set(path, {
      path,
      scenes: scene ? scene.split(/\s*[；·]\s*/) : [],
      comparison,
      status,
      evidence,
      category,
      source,
      journey,
      reason
    })
  }
  const body = raw.match(/^globalThis\.monicaBehaviors = \x60\n([^\x60]+)\n\x60\s*$/m)?.[1]
  assert(body, '缺少旧矩阵')
  for (const line of body.split('\n')) {
    const [id, group, title, action, reserved, environment, gap, sources, scene, orca, ...extra] =
      line.split('\t')
    assert(!behaviors.has(id) && !reserved && !extra.length, `旧行为重复或缺列 ${id}`)
    const row = {
      id,
      group,
      title,
      action,
      environment,
      gap,
      sources: sources.split(' '),
      scenes: scene.split('；')
    }
    if (Object.hasOwn(display, id)) {
      Object.assign(row, { orca, ...display[id] })
    }
    behaviors.set(id, row)
  }
  for (const id of Object.keys(display)) {
    assert(behaviors.has(id), `修改点无对应行为 ${id}`)
  }
  return { release, since, behaviors, scenes, paths }
}
