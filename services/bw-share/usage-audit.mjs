import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import {
  buildUsageAudit,
  renderUsageAuditMarkdown,
  scanUsageIdentities
} from './src/usage-audit.mjs'
import { isUsageDay, readUsageReport, shanghaiDay } from './src/usage-report.mjs'

const [root, startArg, endArg] = process.argv.slice(2)
if (!root) {
  throw new Error('Usage: node usage-audit.mjs DATA_DIR [YYYY-MM-DD YYYY-MM-DD]')
}
const end = endArg ?? shanghaiDay.format(new Date())
if (!isUsageDay(end)) {
  throw new Error(`Invalid end day: ${end}`)
}
let start = startArg
if (!start) {
  let entries = []
  try {
    entries = await readdir(join(root, 'usage-batches'), { withFileTypes: true })
  } catch (error) {
    if (error.code !== 'ENOENT') {
      throw error
    }
  }
  const days = entries
    .filter((e) => e.isDirectory() && /^\d{4}-\d{2}-\d{2}$/.test(e.name))
    .map((e) => e.name)
    .sort()
  if (!days.length) {
    throw new Error(`No usage batches found under ${join(root, 'usage-batches')}`)
  }
  start = days[0]
}
if (!isUsageDay(start) || start > end) {
  throw new Error(`Invalid day range: ${start} ~ ${end}`)
}

const report = await readUsageReport(root, start, end, { profiles: true })
const scan = await scanUsageIdentities(root, start, end)
console.log(renderUsageAuditMarkdown(buildUsageAudit(report, scan, { end })))
