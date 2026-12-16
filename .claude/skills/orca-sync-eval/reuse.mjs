import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { hostname } from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'

const git = (cwd, ...args) =>
  execFileSync('git', args, { cwd, encoding: 'utf8', windowsHide: true }).trim()
const read = (file) => JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
const write = (file, data) => writeFileSync(file, JSON.stringify(data, null, 2), { flag: 'wx' })
// All worktrees of a checkout share this ignored machine-local index.
const main = path.dirname(
  git(import.meta.dirname, 'rev-parse', '--path-format=absolute', '--git-common-dir')
)
const home = path.join(main, '.bw/runtime/verification')
const index = path.join(home, 'orca-sync-eval.json')
const [command, ...args] = process.argv.slice(2)
const register = command === 'register'
assert(
  (register && args.length === 4) ||
    (command === 'check' && !args.length) ||
    (command === 'prepare' && args.length === 4) ||
    (command === 'serve' && !args.length),
  'register MACHINE MANIFEST WORKFLOW_PROFILE SHARING_PROFILE | check | serve | prepare TARGET SHA CATALOG NEW_ROUND'
)
const entry = register
  ? {
      machine: hostname(),
      config: realpathSync(args[0]),
      manifest: realpathSync(args[1]),
      workflow: realpathSync(args[2]),
      sharing: realpathSync(args[3])
    }
  : read(index)
const { machine, config, manifest, workflow, sharing } = entry
assert(machine === hostname() && read(config).machine === machine, '本机记录不匹配')
assert(workflow !== sharing && path.basename(manifest) === 'manifest.json')
for (const file of [config, manifest, workflow, sharing]) {
  assert.equal(realpathSync(file), file)
}
assert(!workflow.startsWith(sharing + path.sep) && !sharing.startsWith(workflow + path.sep))
const saved = read(config)
assert(saved.profile && saved.fixture && saved.fixture === read(manifest).fixture)
for (const dir of [workflow, sharing]) {
  assert.equal(
    read(path.join(dir, 'orca-profile-index.json')).activeProfileId,
    saved.profile,
    '专用 profile 已变更'
  )
}
const run = (script, ...params) =>
  execFileSync(process.execPath, [path.join(import.meta.dirname, script), ...params], {
    stdio: 'inherit',
    windowsHide: true
  })
if (command === 'serve') {
  process.argv[2] = path.dirname(manifest)
  await import('./serve.mjs')
} else {
  run('check-fixtures.mjs', config, manifest)
  if (register) {
    git(main, 'check-ignore', '.bw/runtime/verification/orca-sync-eval.json')
    mkdirSync(home, { recursive: true })
    write(index, entry)
  }
  if (command === 'prepare') {
    const [target, sha, catalog, round] = args
    assert(path.isAbsolute(round) && path.isAbsolute(target))
    for (const rev of [sha, catalog]) {
      assert(/^[a-f0-9]{40}$/.test(rev))
    }
    assert.equal(realpathSync(git(target, 'rev-parse', '--show-toplevel')), realpathSync(target))
    assert.equal(git(target, 'rev-parse', 'HEAD'), sha)
    assert.equal(git(target, 'status', '--porcelain', '--untracked-files=no'), '')
    assert.equal(git(import.meta.dirname, 'rev-parse', '--verify', `${catalog}^{commit}`), catalog)
    mkdirSync(round)
    for (const dir of ['dest', 'logs', 'output']) {
      mkdirSync(path.join(round, dir))
    }
    write(path.join(round, 'pending.json'), {
      environment: config,
      target: realpathSync(target),
      sha,
      catalog,
      output: path.join(round, 'output'),
      M026: { parent: path.join(round, 'dest'), trace: path.join(round, 'logs/clone-trace.jsonl') }
    })
  }
  console.log(JSON.stringify({ index, config, manifest, workflow, sharing }))
}
