// Model only the two disposable CodeHub projects. No network, credentials, or fallback CLI.
const fs = require('node:fs')
const path = require('node:path')
const args = process.argv.slice(2)
const [kind, verb, number] = args
const option = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined)
const emit = (value) => process.stdout.write(`${JSON.stringify(value)}\n`)
function serve() {
  if (kind === '--version') {
    return process.stdout.write('1.3.4\n')
  }
  if (kind === 'auth' && verb === 'status') {
    return process.stdout.write('LOGIN yes\n')
  }
  const name = option('-p')
  if (
    !['fixture/project-A', 'fixture/project-B'].includes(name) ||
    option('-H') !== fs.readFileSync(path.join(__dirname, 'host.txt'), 'utf8')
  ) {
    if (kind === 'issue' && verb === 'update') {
      fs.writeFileSync(path.join(__dirname, 'invalid-target'), 'rejected')
    }
    process.exitCode = 1
    return
  }
  const project = name.split('/')[1]
  const file = path.join(__dirname, `${project}.json`)
  const issue = JSON.parse(fs.readFileSync(file, 'utf8'))
  const record = (action, title = issue.title) =>
    fs.appendFileSync(
      path.join(__dirname, 'access.jsonl'),
      `${JSON.stringify({ action, project, iid: issue.iid, title })}\n`
    )
  if (kind === 'issue' && verb === 'list') {
    record('list')
    return emit([issue])
  }
  if (kind === 'issue' && verb === 'view' && number === '31') {
    record('view')
    return emit(issue)
  }
  if (kind === 'issue' && verb === 'update') {
    const title = option('--title')
    if (
      number !== '31' ||
      !['Beta original', 'Beta revised'].includes(title) ||
      args.length !== 9
    ) {
      record('rejected')
      process.exitCode = 1
      return
    }
    // Both repositories can be changed: a misdirected write must be observable.
    const draft = `${file}.new`
    fs.writeFileSync(
      draft,
      JSON.stringify({ ...issue, title, updated_at: new Date().toISOString() }),
      { flag: 'wx' }
    )
    fs.renameSync(draft, file)
    record('update', title)
    return emit({ ...issue, title })
  }
  if (verb === 'list' || (verb === 'comment' && number === 'list')) {
    return emit([])
  }
  process.exitCode = 1
}
serve()
