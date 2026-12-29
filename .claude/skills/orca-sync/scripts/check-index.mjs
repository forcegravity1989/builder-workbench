import { catalog } from './catalog.mjs'
import { readFileSync } from 'node:fs'

const [inventoryPath, extra] = process.argv.slice(2)
if (!inventoryPath || extra) {
  throw new Error('Usage: node check-index.mjs INVENTORY_JSON')
}

const inventory = JSON.parse(readFileSync(inventoryPath, 'utf8').replace(/^\uFEFF/, ''))
const tracked = new Set(catalog().links.keys())
const current = new Set(inventory.rows.filter((row) => row.modifiedOriginal).map((row) => row.path))
const missing = [...current].filter((path) => !tracked.has(path))
const retired = [...tracked].filter((path) => !current.has(path))
const changedWithoutUpstream = inventory.rows
  .filter((row) => row.preserved === false)
  .map((row) => row.path)
const upstreamExceptions = inventory.rows
  .filter(
    (row) =>
      ['upstream-only', 'same-result'].includes(row.group) &&
      row.candidateResult &&
      !['upstream', 'removed-upstream', 'both-match'].includes(row.candidateResult)
  )
  .map((row) => row.path)
console.log(
  JSON.stringify(
    {
      upstreamExceptions,
      commits: inventory.commits,
      missing,
      retired,
      changedWithoutUpstream
    },
    null,
    2
  )
)
if (missing.length || retired.length || changedWithoutUpstream.length) {
  process.exitCode = 1
}
