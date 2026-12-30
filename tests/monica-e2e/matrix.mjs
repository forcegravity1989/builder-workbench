import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { behaviorScript } from '../../.claude/skills/orca-sync/scripts/catalog.mjs'
import { caseScript } from './case-index.mjs'

function inline(source, reference, content) {
  assert(source.includes(reference), `离线矩阵缺少资源入口 ${reference}`)
  return source.replace(reference, () => content)
}

export function matrixPage(view, bindings, plainIds) {
  const read = (name) => readFileSync(name, 'utf8')
  const font = 'src/renderer/src/assets/fonts/Geist-Variable.woff2'
  const bytes = readFileSync(font).toString('base64')
  const tokens = inline(
    read('docs/04-design-system/tokens.css'),
    `../../${font}`,
    `data:font/woff2;base64,${bytes}`
  )
  const css = inline(read('docs/04-design-system/styles.css'), "@import url('tokens.css');", tokens)
  const guided = 'tests/monica-e2e/cases/sharing/assisted.js'
  const steps = read(guided).replace(/<\/script/gi, '<\\/script')
  let page = read('ref/orca-customizations/matrix.template.html')
  page = inline(
    page,
    '<link rel="stylesheet" href="../../docs/04-design-system/styles.css">',
    `<style>${css}</style>`
  )
  page = inline(page, `<script src="../../${guided}"></script>`, `<script>${steps}</script>`)
  page = inline(
    page,
    '<!-- monica-cases -->',
    `<script>globalThis.monicaScriptIds = ${JSON.stringify(plainIds)};${caseScript(bindings)}</script>`
  )
  return inline(page, '<!-- monica-behaviors -->', `<script>${behaviorScript(view)}</script>`)
}
