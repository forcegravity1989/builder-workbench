import { isUsageDay, readUsageReport } from './src/usage-report.mjs'

const [root, start, end] = process.argv.slice(2)
if (!root || !isUsageDay(start) || !isUsageDay(end) || start > end) {
  throw new Error('Usage: node usage-report.mjs DATA_DIR YYYY-MM-DD YYYY-MM-DD')
}
console.log(JSON.stringify(await readUsageReport(root, start, end), null, 2))
