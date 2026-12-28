import { readFileSync } from 'node:fs'

const [inventoryPath, indexPath] = process.argv.slice(2)
if (!inventoryPath) {
  throw new Error('Usage: node check-index.mjs INVENTORY_JSON [PATHS_TSV]')
}

const inventory = JSON.parse(readFileSync(inventoryPath, 'utf8').replace(/^\uFEFF/, ''))
const entries = readFileSync(
  indexPath ?? new URL('../../../../ref/orca-customizations/paths.tsv', import.meta.url),
  'utf8'
)
  .trimEnd()
  .split(/\r?\n/)
  .slice(1)
const tracked = new Set()
const duplicates = []
for (const line of entries) {
  const path = line.split('\t')[0]
  if (tracked.has(path)) {
    duplicates.push(path)
  }
  tracked.add(path)
}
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
      duplicates,
      missing,
      retired,
      changedWithoutUpstream
    },
    null,
    2
  )
)
if (duplicates.length || missing.length || retired.length || changedWithoutUpstream.length) {
  process.exitCode = 1
}
