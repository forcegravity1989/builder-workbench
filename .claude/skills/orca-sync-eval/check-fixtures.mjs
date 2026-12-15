import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { get } from 'node:http'
import { hostname } from 'node:os'
import path from 'node:path'

const fixture = 'base-1090-synthetic-01'
const readJSON = (file) => JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
const readText = (file) => readFileSync(file, 'utf8')
const hash = (value) => `sha256:${createHash('sha256').update(value).digest('hex')}`
const oid = /^[0-9a-f]{40}$/
const env = Object.fromEntries(
  Object.entries(process.env).filter(
    ([name]) => !/^(?:GIT_|.*PROXY$)|TOKEN|SECRET|PASSWORD|API_KEY|CREDENTIAL/i.test(name)
  )
)
env.GIT_CONFIG_NOSYSTEM = '1'
env.GIT_CONFIG_GLOBAL = process.platform === 'win32' ? 'NUL' : '/dev/null'
env.GIT_TERMINAL_PROMPT = '0'
env.GIT_OPTIONAL_LOCKS = '0'

class CheckError extends Error {}

function check(condition, message) {
  if (!condition) {
    throw new CheckError(message)
  }
}

function git(cwd, ...args) {
  return execFileSync('git', args, {
    cwd,
    env,
    encoding: 'utf8',
    timeout: 10000,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true
  })
}

function checkPage(url) {
  return new Promise((resolve, reject) => {
    const request = get(url, (response) => {
      if (response.statusCode !== 200) {
        response.resume()
        reject(new CheckError('Quick link did not return HTTP 200'))
        return
      }
      let body = ''
      response.setEncoding('utf8')
      response.on('data', (chunk) => {
        body += chunk
        if (body.length > 65536) {
          request.destroy(new CheckError('Quick link page is too large'))
        }
      })
      response.on('end', () => resolve(body))
      response.on('error', reject)
    })
    request.setTimeout(5000, () => request.destroy(new CheckError('Quick link timed out')))
    request.on('error', reject)
  })
}

async function verify(machinePath, manifestPath) {
  check(
    machinePath && manifestPath,
    'Usage: node check-fixtures.mjs <machine.json> <manifest.json>'
  )
  const machine = readJSON(machinePath)
  const manifest = readJSON(manifestPath)
  check(machine.machine === hostname(), 'Machine configuration is for a different host')
  check(
    machine.fixture === fixture && (manifest.fixture === undefined || manifest.fixture === fixture),
    'Fixture identifier does not match'
  )
  const { version, materials, clone } = manifest
  check(version === 'v0.990', 'Fixture version does not match')
  const { M096: preview, M026: checkout } = machine
  const origin = clone.origin
  const port = Number(/^http:\/\/127\.0\.0\.1:([1-9]\d{0,4})$/.exec(origin)?.[1])
  check(port > 0 && port <= 65535, 'Expected a loopback fixture origin')
  const repoUrl = `${origin}/materials.git`
  check(
    preview.url === `${origin}/check` &&
      checkout.url === `${origin}/demo.git` &&
      oid.test(clone.head) &&
      checkout.head === clone.head,
    'Machine URLs or clone commit do not match the manifest'
  )
  const repo = realpathSync(materials.repo)
  const root = path.dirname(repo)
  const acceptance = realpathSync(materials.acceptance)
  check(
    repo === path.join(root, 'materials') && acceptance === path.join(root, 'acceptance'),
    'Expected sibling fixture worktrees'
  )
  const planDir = `.bw/planning/${version}`
  const planPath = `${planDir}/data.json`
  const documentPath = `${planDir}/acceptance.json`
  const report = `${planDir}/acceptance-evidence.html`
  check(
    realpathSync(materials.plan) === path.join(repo, planPath) &&
      realpathSync(materials.document) === path.join(acceptance, documentPath),
    'Plan or acceptance source path does not match'
  )
  check(
    oid.test(materials.ref) &&
      oid.test(materials.acceptanceCommit) &&
      git(repo, 'rev-parse', 'HEAD').trim() === materials.ref &&
      git(acceptance, 'rev-parse', 'HEAD').trim() === materials.acceptanceCommit,
    'Local fixture worktree HEAD does not match'
  )
  const planRaw = readText(path.join(repo, planPath))
  const documentRaw = readText(path.join(acceptance, documentPath))
  check(
    planRaw === git(repo, 'show', `HEAD:${planPath}`) &&
      documentRaw === git(acceptance, 'show', `HEAD:${documentPath}`),
    'Local plan or acceptance document differs from its committed source'
  )
  const plan = JSON.parse(planRaw)
  const document = JSON.parse(documentRaw)
  const matchesCandidate = (candidate) =>
    candidate?.repository === repoUrl &&
    candidate.version === version &&
    candidate.commit === materials.ref
  check(
    plan.version === version &&
      document.version === version &&
      document.planRef.kind === 'committed' &&
      document.planRef.version === version &&
      document.planRef.cycleId === plan.cycleId &&
      document.planRef.revision === hash(planRaw) &&
      document.planRef.sourceCommit === materials.ref &&
      matchesCandidate(document.candidateRef) &&
      document.preparedArtifacts.some(
        (artifact) =>
          artifact.kind === 'verification' &&
          artifact.location === report &&
          matchesCandidate(artifact.candidateRef)
      ),
    'Acceptance source does not match the committed plan and fixture candidate'
  )
  check(
    preview.editor === 'editor.html' &&
      preview.tree === 'tree.html' &&
      preview.report === 'acceptance-evidence.html',
    'Preview filenames do not match'
  )
  const markers = [
    ['编辑器', 'BASE1090 EDITOR A8F3', readText(path.join(repo, preview.editor))],
    ['文件树', 'BASE1090 TREE B4D2', readText(path.join(repo, preview.tree))],
    ['常用链接', 'BASE1090 LINK E6C7', await checkPage(`${origin}/check`)],
    ['验收报告', 'BASE1090 REPORT F3A1', readText(path.join(acceptance, report))]
  ]
  for (const [label, marker, body] of markers) {
    check(
      preview.content[label] === marker && body.includes(marker),
      `Fixture marker mismatch for ${label}`
    )
  }
  check(!existsSync(path.join(root, '.git')), 'Expected fixture service outside the worktrees')
  env.GIT_CEILING_DIRECTORIES = path.dirname(root)
  for (const [url, expected] of [
    [repoUrl, materials.ref],
    [`${origin}/demo.git`, clone.head]
  ]) {
    const actual = git(
      root,
      '-c',
      'http.followRedirects=false',
      '-c',
      'credential.helper=',
      'ls-remote',
      '--exit-code',
      url,
      'HEAD'
    )
    check(actual.trim() === `${expected}\tHEAD`, 'Served Git HEAD does not match')
  }
}

try {
  await verify(...process.argv.slice(2))
  console.log(
    'Verified fixture host, local and served HEADs, preview markers, and acceptance source.'
  )
} catch (error) {
  console.error(
    error instanceof CheckError
      ? error.message
      : 'Unable to read fixture inputs or verify local Git and HTTP services.'
  )
  process.exitCode = 1
}
