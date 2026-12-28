import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { hostname } from 'node:os'
import path from 'node:path'

const [directory, port = '19326', profile = 'local-default'] = process.argv.slice(2)
if (!directory || !/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535 || !profile) {
  throw new Error('Usage: node fixtures.mjs <new-directory> [port] [profile]')
}
const root = path.resolve(directory)
mkdirSync(root)
const gitConfig = path.join(root, 'empty.gitconfig')
const write = (file, content) => writeFileSync(file, content, { flag: 'wx' })
const json = (file, data) => write(file, `${JSON.stringify(data, null, 2)}\n`)
write(gitConfig, '')
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^GIT_/i.test(name)))
env.GIT_CONFIG_NOSYSTEM = '1'
env.GIT_CONFIG_GLOBAL = gitConfig
const git = (cwd, ...args) =>
  execFileSync('git', ['-c', 'commit.gpgsign=false', ...args], {
    cwd,
    env,
    encoding: 'utf8'
  }).trim()
const createRepo = (directory) => {
  mkdirSync(directory)
  git(directory, 'init', '--initial-branch=main', '--template=')
  git(directory, 'config', 'user.name', 'Monica Evaluation')
  git(directory, 'config', 'user.email', 'evaluation@test.invalid')
  git(directory, 'config', 'core.autocrlf', 'false')
}
const commit = (directory, message) => {
  git(directory, 'add', '-A')
  git(directory, 'commit', '-m', message)
  return git(directory, 'rev-parse', 'HEAD')
}
const html = (title, marker) =>
  `<!doctype html><html lang="en"><meta charset="utf-8"><title>${title}</title><body><main><p>${
    marker
  }</p></main></body></html>\n`

const origin = `http://127.0.0.1:${Number(port)}`
const content = {
  编辑器: 'BASE1090 EDITOR A8F3',
  文件树: 'BASE1090 TREE B4D2',
  常用链接: 'BASE1090 LINK E6C7',
  验收报告: 'BASE1090 REPORT F3A1'
}
const materials = path.join(root, 'materials')
const acceptance = path.join(root, 'acceptance')
const seed = path.join(root, 'clone-source')
const bareRoot = path.join(root, 'git')
const parent = path.join(root, 'clone-destination')
for (const directory of [bareRoot, parent]) {
  mkdirSync(directory)
}

createRepo(materials)
const version = 'v0.990'
const materialRel = `.bw/planning/${version}`
const planPath = path.join(materials, materialRel)
mkdirSync(planPath, { recursive: true })
write(
  path.join(materials, '.bw', 'project.toml'),
  'name = "Monica 1090 evaluation"\nbrief = "Synthetic local fixtures"\n'
)
const quick = '评测常用链接 BASE1090'
// Legacy migration input in the project root. The acceptance worktree uses the same app entry.
json(path.join(materials, '.bw', 'quick-links.json'), {
  schemaVersion: 1,
  links: [{ id: 'eval-1090', name: quick, url: `${origin}/check` }]
})
write(path.join(materials, 'editor.html'), html('editor.html', content['编辑器']))
write(path.join(materials, 'tree.html'), html('tree.html', content['文件树']))
write(path.join(root, 'quick.html'), html('quick.html', content['常用链接']))
const plan = {
  schema_version: 3,
  version,
  cycleId: 'eval-plan-1090',
  summary: { progress: '', risks: '' },
  goals: [
    {
      goalId: 'eval-preview',
      title: '合成版面目标',
      owner: 'Monica Evaluation',
      deliverable: '四份本地材料',
      acceptance: '核对材料内容',
      metricTargets: []
    }
  ],
  tasks: []
}
const planRaw = `${JSON.stringify(plan, null, 2)}\n`
write(path.join(planPath, 'data.json'), planRaw)
const materialCommit = commit(materials, 'Add isolated preview fixtures')
git(materials, 'clone', '--bare', '.', path.join(bareRoot, 'materials.git'))
git(materials, 'remote', 'add', 'origin', `${origin}/materials.git`)
git(materials, 'worktree', 'add', '-b', `bw/${version}/acceptance`, acceptance, 'main')

const report = 'acceptance-evidence.html'
const location = `${materialRel}/${report}`
const candidateRef = { repository: `${origin}/materials.git`, version, commit: materialCommit }
write(path.join(acceptance, location), html(report, content['验收报告']))
const acceptanceDoc = {
  schema_version: 3,
  version,
  cycleId: 'eval-acceptance-1090',
  planRef: {
    kind: 'committed',
    version,
    cycleId: plan.cycleId,
    revision: `sha256:${createHash('sha256').update(planRaw).digest('hex')}`,
    sourceCommit: materialCommit
  },
  candidateRef,
  preparedArtifacts: [
    {
      artifactId: 'preview-evidence',
      kind: 'verification',
      location,
      candidateRef,
      generatedAt: new Date().toISOString()
    }
  ],
  results: [{ goalId: 'eval-preview', readings: [], note: '', nextStep: '' }]
}
json(path.join(acceptance, materialRel, 'acceptance.json'), acceptanceDoc)
const acceptanceCommit = commit(acceptance, 'Register synthetic acceptance evidence')

createRepo(seed)
write(path.join(seed, '.bw-placeholder'), 'Local synthetic clone checkout\n')
const groups = 25
const filesPerGroup = 1000
for (let group = 0; group < groups; group++) {
  const directory = path.join(seed, 'files', String(group).padStart(2, '0'))
  mkdirSync(directory, { recursive: true })
  for (let i = 0; i < filesPerGroup; i++) {
    const name = `${String(i).padStart(4, '0')}.txt`
    write(path.join(directory, name), `checkout fixture ${group}/${name}\n`)
  }
}
const head = commit(seed, 'Seed delayed checkout with synthetic files')
git(seed, 'clone', '--bare', '.', path.join(bareRoot, 'demo.git'))
git(bareRoot, '--git-dir=demo.git', 'repack', '-ad')

const fixture = {
  version,
  fixture: 'base-1090-synthetic-01',
  materials: {
    repo: materials,
    acceptance,
    ref: materialCommit,
    acceptanceCommit,
    plan: path.join(planPath, 'data.json'),
    document: path.join(acceptance, materialRel, 'acceptance.json')
  },
  clone: {
    origin,
    head,
    files: groups * filesPerGroup + 1,
    parent,
    smoke: path.join(root, 'clone-smoke')
  }
}
json(path.join(root, 'manifest.json'), fixture)
json(path.join(root, 'machine.json'), {
  machine: hostname(),
  fixture: fixture.fixture,
  profile,
  M096: {
    editor: 'editor.html',
    tree: 'tree.html',
    quick,
    url: `${origin}/check`,
    report,
    reportPath: [],
    content
  },
  M026: {
    url: `${origin}/demo.git`,
    folder: 'demo',
    head,
    open: ['[data-workbench-onboard]', 'text=从 URL 克隆']
  }
})
console.log(JSON.stringify(fixture, null, 2))
