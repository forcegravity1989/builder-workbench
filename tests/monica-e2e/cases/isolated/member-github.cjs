// Stand in only for gh. The real main process selects the repository and writes the request.
const fs = require('node:fs')
const path = require('node:path')
const args = process.argv.slice(2)
const mark = (row) =>
  fs.appendFileSync(path.join(__dirname, 'patches.jsonl'), `${JSON.stringify(row)}\n`)
const target = args.find((arg) => arg.startsWith('repos/'))
const match = /^repos\/monica-fixture\/(member-alpha|member-beta)\/issues\/31$/.exec(target || '')
if (
  !args.includes('api') ||
  !args.includes('PATCH') ||
  !match ||
  args[args.indexOf('--input') + 1] !== '-'
) {
  if (args.includes('PATCH') || args.includes('edit')) {
    mark({ rejected: true })
  }
  process.exit(1)
}
const payload = JSON.parse(fs.readFileSync(0, 'utf8'))
if (Object.keys(payload).length !== 1 || !Object.hasOwn(payload, 'body')) {
  throw new Error('只允许修改正文')
}
const { body } = payload
if (typeof body !== 'string' || !body.length) {
  throw new Error('缺少议题正文')
}
mark({ target, body })
fs.writeFileSync(path.join(__dirname, `${match[1]}.txt`), body)
process.stdout.write(JSON.stringify({ body }))
