import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { behaviorScript } from '../../.claude/skills/orca-sync/scripts/catalog.mjs'
import { guideScript } from './guides.mjs'
import { caseScript } from './case-index.mjs'

function inline(source, reference, content) {
  assert(source.includes(reference), `离线矩阵缺少资源入口 ${reference}`)
  return source.replace(reference, () => content)
}

export function matrixPage(view, bindings, plainIds, guides) {
  const read = (name) => readFileSync(name, 'utf8')
  const font = 'src/renderer/src/assets/fonts/Geist-Variable.woff2'
  const bytes = readFileSync(font).toString('base64')
  const tokens = inline(
    read('docs/04-design-system/tokens.css'),
    `../../${font}`,
    `data:font/woff2;base64,${bytes}`
  )
  const css = inline(read('docs/04-design-system/styles.css'), "@import url('tokens.css');", tokens)
  let page = read('ref/orca-customizations/matrix.template.html')
  page = inline(
    page,
    '<link rel="stylesheet" href="../../docs/04-design-system/styles.css">',
    `<style>${css}</style>`
  )
  page = inline(page, '<!-- monica-guides -->', `<script>${guideScript(guides)}</script>`)
  page = inline(page, '<!-- monica-cases -->', `<script>${caseScript(bindings, plainIds)}</script>`)
  return inline(page, '<!-- monica-behaviors -->', `<script>${behaviorScript(view)}</script>`)
}
