import { createHash, randomInt } from 'node:crypto'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

export const root = 'ref/orca-customizations/'
export const hash = (value) => createHash('sha256').update(value).digest('hex')
export const freshId = /^M\d{30}$/
export const recordId = /^M(?:\d{3}|\d{30})$/

// Keep filenames short on Windows. The full path/name inside the record is authoritative.
export function filename(kind, key) {
  assert(typeof key === 'string' && key.trim() && !/[\t\r\n]/.test(key), '记录标识无效')
  if (kind === 'behaviors') {
    assert(recordId.test(key), `行为编号无效 ${key}`)
    return `${kind}/${key}.json`
  }
  assert(['paths', 'scenes'].includes(kind))
  const label = (kind === 'paths' ? key.split('/').at(-1) : key)
    .replace(/[^\p{L}\p{N}_.-]+/gu, '-')
    .slice(0, 40)
  return `${kind}/${hash(key).slice(0, 20)}-${label}.json`
}

// Keep a content fingerprint on the same line in every revision. Plain Git must
// conflict even if two PRs edit distant fields and the host ignores merge drivers.
export function stamped(data) {
  const body = { ...data }
  delete body.revision
  return { revision: hash(JSON.stringify(body)), ...body }
}

export function parse(text, name) {
  const value = JSON.parse(text)
  // Ignore formatting outside strings, but never let duplicate keys disappear on save.
  const compact = text.replace(/"(?:[^"\\]|\\.)*"|\s+/g, (token) =>
    token.startsWith('"') ? token : ''
  )
  assert(compact === JSON.stringify(value), `键重复或 JSON 不规范 ${name}`)
  return value
}

const format = (value) => `${JSON.stringify(value, null, 2)}\n`
function create(kind, key, data) {
  const file = root + filename(kind, key)
  writeFileSync(file, format(data), { flag: 'wx' })
  return file
}

function run([mode, ...args]) {
  assert(existsSync(`${root}baseline.json`), '请在 Monica 仓库根目录执行')
  if (mode === 'new' && !args.length) {
    // 10^30 possible decimal strings, including leading zeroes. Never convert an ID to Number.
    const id = `M${Array.from({ length: 3 }, () => String(randomInt(10 ** 10)).padStart(10, '0')).join('')}`
    create(
      'behaviors',
      id,
      stamped({
        id,
        group: '',
        title: '',
        action: '',
        environment: '',
        gap: '',
        sources: [],
        scenes: [],
        orca: '',
        feature: '',
        intent: '',
        changes: {
          key: { label: '', type: '', origin: '', expected: '', source: '', owner: '', exit: '' }
        }
      })
    )
    console.log(id)
    return
  }
  if (mode === 'save' && args.length) {
    for (const id of args) {
      const file = root + filename('behaviors', id)
      const data = parse(readFileSync(file, 'utf8'), file)
      assert.equal(data.id, id, '不能改行为编号')
      writeFileSync(file, format(stamped(data)))
      console.log(file)
    }
    return
  }
  if (['path', 'scene'].includes(mode) && args.length === 1) {
    const key = args[0],
      kind = `${mode}s`
    const file = root + filename(kind, key)
    if (!existsSync(file)) {
      create(
        kind,
        key,
        mode === 'path'
          ? {
              path: key,
              scenes: [],
              comparison: '',
              status: '',
              evidence: '',
              category: '',
              source: '',
              journey: '',
              reason: ''
            }
          : { name: key, scope: '', acceptance: '', references: '' }
      )
    }
    console.log(file)
    return
  }
  throw new Error(
    '用法 node ref/orca-customizations/w.mjs new | save ID... | path 原生路径 | scene 场景名'
  )
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  run(process.argv.slice(2))
}
