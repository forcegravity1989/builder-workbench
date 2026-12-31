import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync, lstatSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import { catalogAt, behaviorScript } from '../orca-sync/scripts/catalog.mjs'
import { guideDirectory, readGuides, guideScript } from '../../../tests/monica-e2e/guides.mjs'
import { caseScriptAt } from '../../../tests/monica-e2e/case-index.mjs'
import { cases } from './cases.mjs'
import { assessment, retention } from './outcomes.mjs'
import { seal } from './seal.mjs'
import { review, sourceReview } from './review.mjs'

const args = process.argv.slice(2)
const freeze = args.at(-1) === '--freeze'
if (freeze) {
  args.pop()
}
const snapshot = args.at(-2) === '--case-snapshot' ? args.splice(-2)[1] : undefined
const [root, revision, versionsFile, ...extra] = args
if (root && existsSync(path.join(root, 'frozen.json'))) {
  throw new Error('报告已冻结，请另开目录')
}
const ids = [...new Set([...Object.keys(cases), 'M109', 'M110', 'M162', 'M149'])]
const dedicated = ['M086']
const standard = ids.filter((id) => !dedicated.includes(id))
const desktop = standard.filter((id) => id !== 'M091')
const stages = ['base', 'first', 'repair']
const runs = {}
const shaPattern = /^[0-9a-f]{40}$/
const restartModes = new Set(['native', 'supervised'])
const git = (...args) =>
  execFileSync('git', args, {
    encoding: 'utf8',
    cwd: import.meta.dirname,
    maxBuffer: 16 * 1024 * 1024
  })
if (!root || extra.length || args.includes('--case-snapshot')) {
  throw new Error(
    '用法：node report.mjs OUTPUT CATALOG [VERSIONS.json] [--case-snapshot FILE] [--freeze]'
  )
}
if (!shaPattern.test(revision)) {
  throw new Error('请指定矩阵完整提交')
}
const read = (file) => JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
function supervisionEvidence(stage, run) {
  const file = `${stage}/M084-launcher/supervision.json`
  const absolute = path.join(root, file)
  if (!existsSync(absolute)) {
    return { file, issue: '缺少监督启动器记录' }
  }
  let record
  let digest
  try {
    const contents = readFileSync(absolute)
    digest = createHash('sha256').update(contents).digest('hex')
    record = JSON.parse(contents.toString('utf8').replace(/^\uFEFF/, ''))
  } catch {
    return { file, digest, issue: '监督启动器记录不可读' }
  }
  const { runner, cleanup, instances, requests, initialGrants, error } = record ?? {}
  const processMatch =
    Array.isArray(run.instances) &&
    run.instances.length === 3 &&
    Array.isArray(instances) &&
    run.instances.every(({ pid, port }, generation) => {
      const instance = instances[generation]
      return instance?.generation === generation && instance.pid === pid && instance.port === port
    }) &&
    Array.isArray(requests) &&
    requests.length === 2 &&
    requests.every((request, index) => {
      const [previous, current] = run.instances.slice(index, index + 2)
      return (
        request?.sequence === index + 1 &&
        request.previousPid === previous.pid &&
        request.previousPort === previous.port &&
        request.previousPortReleased === true &&
        request.currentPid === current.pid &&
        request.currentPort === current.port
      )
    })
  if (
    error ||
    runner?.code !== 0 ||
    runner.signal !== null ||
    runner.halted !== true ||
    !processMatch
  ) {
    return { file, digest, issue: '监督启动器未完成本轮重启' }
  }
  const ports = new Set(run.instances.map(({ port }) => port))
  if (
    initialGrants !== 0 ||
    cleanup?.remaining !== 0 ||
    !Array.isArray(cleanup.errors) ||
    cleanup.errors.length ||
    !Array.isArray(cleanup.releasedPorts) ||
    cleanup.releasedPorts.length !== ports.size ||
    ![...ports].every((port) => cleanup.releasedPorts.includes(port))
  ) {
    return { file, digest, issue: '监督启动器未确认授权清零和端口释放' }
  }
  return { file, digest, remainingGrants: cleanup.remaining, releasedPorts: cleanup.releasedPorts }
}
const { target, ...versions } = versionsFile ? read(versionsFile) : {}
if (
  versionsFile &&
  (!versions?.base ||
    Object.entries(versions).some(
      ([stage, sha]) => !stages.includes(stage) || typeof sha !== 'string' || !shaPattern.test(sha)
    ))
) {
  throw new Error('版本文件须指定 base 的完整提交，可同时指定 first 和 repair')
}
const source = (file) => git('show', `${revision}:${file}`)
const cwd = path.resolve(import.meta.dirname, '../../..')
const view = catalogAt(revision, cwd)
const tool = git('rev-parse', 'HEAD').trim()
const template = 'ref/orca-customizations/matrix.template.html'
const modern = !!git('ls-tree', '--full-tree', revision, '--', template).trim()
const matrix = source(modern ? template : 'ref/orca-customizations/matrix.html')
const behaviors = modern ? behaviorScript(view) : source('ref/orca-customizations/behaviors.js')
const caseSlot = modern ? '<!-- monica-cases -->' : '<script src="case-index.js"></script>'
const behaviorSlot = modern ? '<!-- monica-behaviors -->' : '<script src="behaviors.js"></script>'
const caseData = caseScriptAt(revision, snapshot)
const guideSlot = '<!-- monica-guides -->'
const legacyGuides = '<script src="../../tests/monica-e2e/cases/sharing/assisted.js"></script>'
function inlineGuides() {
  if (matrix.includes(guideSlot)) {
    const files = git('ls-tree', '--full-tree', '--name-only', `${revision}:${guideDirectory}`)
      .trim()
      .split('\n')
    return `<script>${guideScript(readGuides(files, source))}</script>`
  }
  const steps = source('tests/monica-e2e/cases/sharing/assisted.js').replace(
    /<\/script/gi,
    '<\\/script'
  )
  return `<script>${steps}</script>`
}
const css = source('docs/04-design-system/styles.css')
if (
  !matrix.includes('class="expected"') ||
  !matrix.includes('</body>') ||
  !matrix.includes('id="reset"') ||
  !matrix.includes('id="content"') ||
  !matrix.includes('id="q"') ||
  !matrix.includes(caseSlot) ||
  !matrix.includes(behaviorSlot) ||
  (modern && !matrix.includes(guideSlot) && !matrix.includes(legacyGuides))
) {
  throw new Error('矩阵入口已变更，请复核渲染接口')
}
for (const id of ids) {
  if (!view.behaviors.has(id)) {
    throw new Error(`矩阵缺少 ${id}`)
  }
  const row = (runs[id] = {})
  for (const stage of stages) {
    const dir = path.join(root, stage, id)
    const file = path.join(dir, 'result.json')
    if (!existsSync(file)) {
      continue
    }
    const run = read(file)
    if (dedicated.includes(id)) {
      run.partial = true
    }
    if (
      run.stage !== stage ||
      run.id !== id ||
      run.tool !== tool ||
      run.catalog !== revision ||
      !run.fixture ||
      !shaPattern.test(run.sha) ||
      (versions[stage] && versions[stage] !== run.sha) ||
      (row.fixture && row.fixture !== run.fixture)
    ) {
      throw new Error(`工具、版本或夹具不一致 ${id}`)
    }
    versions[stage] = run.sha
    row.fixture = run.fixture
    const arrays = ['checks', 'steps', 'issues', 'events', 'shots']
    const malformed = arrays.some(
      (key) =>
        (run[key] != null || !['issues', 'events'].includes(key)) &&
        (!Array.isArray(run[key]) ||
          run[key].some(
            (value) =>
              value == null || (key === 'checks' && (typeof value.ok !== 'boolean' || !value.label))
          ))
    )
    for (const key of arrays) {
      run[key] = Array.isArray(run[key]) ? run[key].filter((value) => value != null) : []
    }
    const shots = run.shots
    run.shots = shots.filter((s) => {
      if (typeof s?.file !== 'string' || !/^\d+\.png$/.test(s.file)) {
        return false
      }
      const image = path.join(dir, s.file)
      return (
        existsSync(image) &&
        lstatSync(image).isFile() &&
        createHash('sha256').update(readFileSync(image)).digest('hex') === s.digest
      )
    })
    if (
      !Number.isFinite(run.start) ||
      !Number.isFinite(run.end) ||
      run.end < run.start ||
      malformed ||
      !['通过', '失败', '阻断'].includes(run.status) ||
      (run.status === '失败' && !run.checks.some((c) => c.ok === false)) ||
      !run.end ||
      run.invalid ||
      run.shots.length !== shots.length ||
      (run.status === '通过' &&
        (!run.complete ||
          run.block ||
          run.issues?.length ||
          !run.shots.length ||
          !run.checks.length ||
          run.checks.some((c) => c.ok !== true)))
    ) {
      run.invalid = true
      run.status = '阻断'
      run.block = [run.block, '缺失证据或运行未结束'].filter(Boolean).join(' · ')
    }
    if (id === 'M084' && run.restartMode === 'supervised') {
      const supervision = supervisionEvidence(stage, run)
      run.events ??= []
      run.events.push({ label: '监督重启与独立清理', actual: supervision })
      if (supervision.issue) {
        run.invalid = true
        run.status = '阻断'
        run.block = [run.block, supervision.issue].filter(Boolean).join(' · ')
      }
    }
    row[stage] = run
  }
}
if (!versions.base) {
  throw new Error('请提供基线结果或含 base 的版本文件')
}
for (const sha of new Set(Object.values(versions))) {
  git('cat-file', '-e', `${sha}^{commit}`)
}
function differentModes(a, b) {
  if (a.id === 'M091') {
    return !['physical', 'loopback'].includes(a.topology) || a.topology !== b.topology
  }
  return a.id === 'M084' && (!restartModes.has(a.restartMode) || a.restartMode !== b.restartMode)
}
function differences(a, b) {
  const compared = { regressed: [], recovered: [], existing: [], unverified: [] }
  if (!a || !b || a.invalid || b.invalid || differentModes(a, b)) {
    return compared
  }
  const keys = new Set([...a.checks, ...b.checks].map((c) => c.label))
  for (const key of keys) {
    const before = a.checks.find((c) => c.label === key)
    const after = b.checks.find((c) => c.label === key)
    if (!before || !after) {
      compared.unverified.push(key)
    } else if (before.ok && !after.ok) {
      compared.regressed.push(key)
    } else if (!before.ok && after.ok) {
      compared.recovered.push(key)
    } else if (!before.ok && !after.ok) {
      compared.existing.push(key)
    }
  }
  return compared
}
function compare(a, b, checks) {
  if (!a || !b) {
    return '未验'
  }
  if (differentModes(a, b)) {
    return '不可比'
  }
  if ([a, b].some((r) => !['通过', '失败'].includes(r.status))) {
    return '阻断'
  }
  if (a.partial || b.partial) {
    return '部分实测'
  }
  if (checks.unverified.length) {
    return '不可比'
  }
  if (a.status === '通过') {
    return b.status === '通过' ? '保持' : '疑似新增回退'
  }
  if (b.status === '通过') {
    return '恢复'
  }
  const failed = (r) =>
    r.checks
      .filter((c) => !c.ok)
      .map((c) => c.label)
      .sort()
      .join('|')
  return failed(a) === failed(b) ? '既有缺口' : '失败项有变化'
}
function summarize(stage, scope) {
  const checks = Object.fromEntries(
    ids.map((id) => [id, differences(runs[id].base, runs[id][stage])])
  )
  const classification = Object.fromEntries(
    ids.map((id) => [id, compare(runs[id].base, runs[id][stage], checks[id])])
  )
  const base = scope.filter((id) => runs[id].base?.status === '通过')
  const kept = base.filter((id) => classification[id] === '保持')
  const lost = base.filter((id) => classification[id] === '疑似新增回退')
  const unknown = base.filter((id) => !kept.includes(id) && !lost.includes(id))
  const baselineUnknown = scope.filter((id) => !['通过', '失败'].includes(runs[id].base?.status))
  const incomparable = scope.filter((id) => classification[id] === '不可比')
  const rate =
    hasScope &&
    versions.base &&
    versions[stage] &&
    versions.base !== versions[stage] &&
    base.length &&
    !unknown.length &&
    !baselineUnknown.length
      ? Math.round((kept.length / base.length) * 1000) / 10
      : null
  const regressed = scope.filter((id) => checks[id].regressed.length)
  const pending = scope.filter((id) => ['base', stage].some((k) => !reviews.results[k]?.[id]))
  const concerns = scope.filter((id) =>
    ['base', stage].some((k) => {
      const item = reviews.results[k]?.[id]
      return item && item.verdict !== '未发现遗漏'
    })
  )
  return {
    base,
    kept,
    lost,
    unknown,
    incomparable,
    baselineUnknown,
    rate,
    classification,
    regressed,
    checks,
    pending,
    concerns
  }
}
const reviews = review({ root, revision, tool, versions, ids, runs, view })
const hasScope = reviews.inventory?.total > 0 && reviews.inventory.missing.length === 0
const code = sourceReview(
  root,
  revision,
  versions,
  target,
  view,
  reviews.inventory,
  runs,
  reviews.results
)
const assessments = Object.fromEntries(
  Object.keys(versions).map((stage) => [stage, assessment(reviews, runs, stage)])
)
const timing = Object.fromEntries(
  stages.map((stage) => {
    const list = ids
      .map((id) => runs[id][stage])
      .filter((r) => r?.end)
      .sort((a, b) => a.start - b.start)
    let end = 0,
      ms = 0
    for (const r of list) {
      ms += Math.max(0, r.end - Math.max(end, r.start))
      end = Math.max(end, r.end)
    }
    return [stage, { runs: list.length, elapsedMs: list.length ? ms : null }]
  })
)
const data = {
  frozenAt: freeze ? new Date().toISOString() : null,
  code,
  target,
  assessments,
  reviews,
  timing,
  desktop,
  desktopOnly: { first: summarize('first', desktop), repair: summarize('repair', desktop) },
  revision,
  tool,
  versions,
  ids,
  runs,
  dedicated,
  first: summarize('first', standard),
  repair: summarize('repair', standard)
}
for (const stage of ['first', 'repair']) {
  const comparable = hasScope && versions[stage] && versions[stage] !== versions.base
  data[stage].verified = retention(assessments, stage, data[stage].classification, comparable)
}
writeFileSync(path.join(root, 'summary.json'), JSON.stringify(data, null, 2))
const viewer = readFileSync(new URL('./viewer.js', import.meta.url), 'utf8')
const evaluationCss = `
.evaluation-summary {
  margin: 18px 0 0;
  padding: 14px 20px;
  border: 1px solid var(--line);
  border-radius: 12px;
  background: var(--color-surface);
  overflow-wrap: anywhere;
}
.evaluation-summary p {margin:6px 0}
.evaluation-summary small {display:block; color:var(--mid)}
.evaluation-summary summary {cursor:pointer;padding:5px 0}
.eval-head, .evaluation-summary .toolbox {display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.eval-head {justify-content:space-between;font-size:16px}
.eval-grid {display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:16px;margin:16px 0}
.eval-grid>div {border-left:3px solid var(--line);padding-left:14px;font-size:13px}
.eval-grid strong {font-size:24px;display:block}
.eval-pass {color:var(--green,#136549)}
.eval-human {color:var(--amber);font-weight:650}
.evaluation-summary button:disabled {opacity:.55}
.evaluation-summary .toolbox {
  flex-wrap: wrap;
  margin-top: 8px;
}
.expected .evaluation {
  margin-top: 10px;
  padding-top: 8px;
  border-top: 1px solid var(--line);
  color: var(--mid);
  font-size: 13px;
}
.evaluation img {
  display: block;
  width: 100%;
  max-width: 420px;
  height: auto;
  margin: 6px 0 12px;
}
@media print {
  .evaluation-summary button { display: none; }
}
`
const html = matrix
  .replace(matrix.includes(guideSlot) ? guideSlot : legacyGuides, inlineGuides)
  .replace(caseSlot, () => `<script>${caseData}</script>`)
  .replace(behaviorSlot, '<script src="behaviors.js"></script>')
  .replace('../../docs/04-design-system/styles.css', 'styles.css')
  .replace('实际验证结果和截图见当次同步 PR。', '展开各行查看检视和可用的实测证据。')
  .replace(
    '</body>',
    () =>
      `<script type="application/json" id="eval-data">${JSON.stringify(data).replaceAll(
        '<',
        '\\u003c'
      )}</script><script>${viewer}</script></body>`
  )
writeFileSync(path.join(root, 'behaviors.js'), behaviors)
writeFileSync(path.join(root, 'styles.css'), css + evaluationCss)
writeFileSync(
  path.join(root, 'tokens.css'),
  source('docs/04-design-system/tokens.css').replace(/@font-face\s*\{[^}]+\}/g, '')
)
writeFileSync(path.join(root, 'matrix.html'), html)
if (freeze) {
  seal(root, data)
}
console.log('matrix.html', data.versions, data.first.verified, data.repair.verified)
