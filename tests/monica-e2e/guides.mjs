import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'

export const guideDirectory = 'tests/monica-e2e/guides'

export function readGuides(
  files = readdirSync(guideDirectory),
  read = (file) => readFileSync(file, 'utf8')
) {
  const guides = {}
  for (const file of [...files].sort()) {
    const match = /^(M\d{3,})\.json$/.exec(file)
    assert(match, `复验步骤文件名必须使用行为编号 ${file}`)
    const id = match[1]
    const items = JSON.parse(read(`${guideDirectory}/${file}`))
    assert(Array.isArray(items) && items.length, `${id} 缺少复验步骤`)
    guides[id] = items
  }
  return guides
}

export function guideScript(guides) {
  return `globalThis.monicaGuides = JSON.parse(${JSON.stringify(JSON.stringify(guides)).replaceAll(
    '<',
    '\\u003c'
  )})`
}
