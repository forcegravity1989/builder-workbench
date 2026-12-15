import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'

const folder = 'ref/orca-customizations/'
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
    const [id, group, title, action, expected, environment, gap, sources, scene] = fields
    assert(
      fields.length === 10 && fields.every((v, i) => i === 6 || v.trim()),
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
    behaviors.set(id, {
      id,
      group,
      title,
      action,
      expected,
      environment,
      gap,
      sources: refs,
      scenes: links
    })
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
