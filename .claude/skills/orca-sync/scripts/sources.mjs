import { execFileSync } from 'node:child_process'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { root, parse, filename, stamped } from '../../../../ref/orca-customizations/w.mjs'

// Read blobs without checking out a branch or evaluating its scripts. One batch
// keeps Git startup cost independent of the number of records on Windows.
export function filesAt(ref, cwd, dir) {
  const git = (args, input) =>
    execFileSync('git', args, { cwd, input, maxBuffer: 128 * 1024 * 1024 })
  const sha = git(['rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`])
    .toString()
    .trim()
  const names = git(['ls-tree', '--full-tree', '-rz', sha, '--', `${dir}/`])
    .toString()
    .split('\0')
    .filter(Boolean)
  const records = names.map((line) => {
    const match = /^100(?:644|755) blob ([a-f0-9]+)\t(.+)$/u.exec(line)
    assert(match, `只允许普通文件 ${line}`)
    return match
  })
  assert(records.length, `${dir} 目录为空或不存在`)
  const bytes = git(['cat-file', '--batch'], records.map((r) => `${r[1]}\n`).join(''))
  let offset = 0
  const files = new Map()
  for (const [, oid, path] of records) {
    const end = bytes.indexOf(10, offset)
    const [actual, type, length] = bytes.toString('ascii', offset, end).split(' ')
    assert(actual === oid && type === 'blob' && /^\d+$/.test(length), `Git 读回错误 ${path}`)
    offset = end + 1 + Number(length)
    assert.equal(bytes[offset], 10, `Git 读回不完整 ${path}`)
    files.set(path, bytes.toString('utf8', end + 1, offset))
    offset++
  }
  return files
}

const kinds = { behaviors: 'id', paths: 'path', scenes: 'name' }
export function workingFiles(cwd) {
  const read = (name) => readFileSync(join(cwd, root, name), 'utf8')
  const files = new Map([[`${root}baseline.json`, read('baseline.json')]])
  for (const kind of Object.keys(kinds)) {
    for (const entry of readdirSync(join(cwd, root, kind), { withFileTypes: true })) {
      assert(entry.isFile(), `只允许独立文件 ${entry.name}`)
      const name = `${kind}/${entry.name}`
      files.set(root + name, read(name))
    }
  }
  return files
}

export function decode(files) {
  const base = parse(files.get(`${root}baseline.json`), 'baseline.json')
  const data = { ...base, behaviors: new Map(), scenes: new Map(), paths: new Map() }
  for (const name of [...files.keys()].sort()) {
    const kind = name.slice(root.length).split('/')[0]
    if (!Object.hasOwn(kinds, kind)) {
      continue
    }
    const obj = parse(files.get(name), name)
    const key = obj[kinds[kind]]
    assert.equal(name, root + filename(kind, key), `文件位置与标识不符 ${name}`)
    if (kind === 'behaviors') {
      // CI requires the fingerprint in one fixed line, independent of pretty-printers.
      const { revision, ...body } = obj
      assert.equal(
        revision,
        stamped(body).revision,
        `请核对改动后执行 node ${root}w.mjs save ${key}`
      )
      assert.equal(
        files.get(name).replaceAll('\r\n', '\n').split('\n', 2)[1],
        `  "revision": "${revision}",`,
        `指纹必须在首个字段独占一行 ${key}`
      )
      data.behaviors.set(key, body)
    } else {
      data[kind].set(key, obj)
    }
  }
  return data
}
