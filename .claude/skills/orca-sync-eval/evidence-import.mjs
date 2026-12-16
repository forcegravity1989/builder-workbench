import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  writeFileSync
} from 'node:fs'
import path from 'node:path'
import { cases } from './cases.mjs'

const [, , output, input, ...extra] = process.argv
assert(
  output && input && !extra.length,
  '用法 node evidence-import.mjs <汇总目录> <批次或专项目录>'
)
assert(!existsSync(path.resolve(output, 'frozen.json')), '本轮已冻结，请另建目录')
const source = realpathSync(input)
const tool = execFileSync('git', ['rev-parse', 'HEAD'], {
  cwd: import.meta.dirname,
  encoding: 'utf8'
}).trim()
const statuses = ['通过', '失败', '阻断']

function directory(root, name, create = false) {
  const dir = path.join(root, name)
  if (create && !existsSync(dir)) {
    mkdirSync(dir)
  }
  assert(lstatSync(dir).isDirectory(), '需要本地证据目录，不能使用链接')
  return dir
}

function bytes(dir, name) {
  const file = path.join(dir, name)
  assert(lstatSync(file).isFile(), '证据必须为普通文件')
  return readFileSync(file)
}

const read = (dir, name) =>
  JSON.parse(
    bytes(dir, name)
      .toString('utf8')
      .replace(/^\uFEFF/, '')
  )
const digest = (data) => createHash('sha256').update(data).digest('hex')

function identity({ stage, sha, catalog, fixture, start, end, tool: revision }) {
  assert(['base', 'first', 'repair'].includes(stage), '无效的阶段')
  assert(revision === tool, '缺少工具版本或版本不一致，请在生成证据的工具提交汇入')
  assert.match(sha, /^[a-f0-9]{40}$/)
  assert.match(catalog, /^[a-f0-9]{40}$/, '缺少冻结矩阵，请使用新工具另轮复跑')
  assert(typeof fixture === 'string' && fixture.trim(), '缺少夹具版本')
  assert(
    Number.isSafeInteger(start) && Number.isSafeInteger(end) && start > 0 && end >= start,
    '起止时间无效'
  )
  return { stage, sha, catalog, fixture, tool, start, end }
}

function blocked(run, reason) {
  run.status = '阻断'
  run.complete = false
  run.block = [run.block, reason].filter(Boolean).join(' · ')
}

function batchEntry(row) {
  const { id, stage } = row
  assert(
    typeof id === 'string' && /^M\d{3,}$/.test(id) && Object.hasOwn(cases, id),
    '批次编号不在注册表中'
  )
  const meta = identity(row)
  assert(statuses.includes(row.status), '批次缺少最终状态')
  // Never resolve a path supplied by batch.json, including its original machine's output path.
  const folder = directory(source, id)
  const file = path.join(folder, stage, id, 'result.json')
  if (!existsSync(file)) {
    assert(row.status === '阻断', '缺少批次原始结果')
    return {
      run: {
        ...meta,
        id,
        steps: [],
        events: [],
        issues: [],
        checks: [],
        shots: [],
        instances: [],
        complete: false,
        status: '阻断',
        block: row.cleanupError
          ? '批次启动或执行中断且清理异常'
          : '批次启动或执行中断，查本机批次日志'
      }
    }
  }
  const dir = directory(directory(folder, stage), id)
  const run = read(dir, 'result.json')
  for (const key of ['id', 'stage', 'tool', 'sha', 'catalog', 'fixture']) {
    assert.equal(run[key], row[key], `${id} 批次与单项版本或夹具不一致`)
  }
  if (row.status === '阻断' || row.error || row.cleanupError) {
    blocked(
      run,
      row.cleanupError ? '批次清理异常，请核对专用进程回收' : '批次执行阻断，查本机批次日志'
    )
    if (!run.end) {
      run.end = row.end
      run.invalid = true
    }
  } else {
    assert.equal(run.status, row.status, `${id} 批次与单项状态不一致`)
  }
  assert(run.start >= row.start && run.end <= row.end, '单项结果不属于本轮时间范围')
  return { dir, run }
}

function annotationEntries(record) {
  const meta = identity({ ...record, tool: record.toolSha })
  const shared = record.id === 'M149'
  const ids = shared ? [record.id] : record.ids
  const { cleanup } = record
  const cleaned = shared
    ? cleanup.browserProfileClosed === true &&
      cleanup.serviceClosed === true &&
      cleanup.trackedWorktreeUnchanged === true
    : cleanup.ownedShellStopped === true && cleanup.trackedSourceUnchanged === true
  return ids.map((id) => {
    assert(shared || ['M109', 'M110', 'M162'].includes(id), '未知专项')
    const item = shared ? record : record.cases[id]
    const issues = shared ? record.issues : [...record.issues, ...(item?.issues ?? [])]
    const skipped = shared
      ? [{ name: '内网分享', reason: '仅验证回环 Chrome，未验证内网部署和单点登录' }]
      : (item?.skipped ?? [])
    const checks = (item?.checks ?? []).map(({ name, ok, observed }) => ({
      label: name,
      ok,
      actual: observed
    }))
    const shots = (item?.screenshots ?? []).map(({ name, file, sha256 }, i) => {
      assert.equal(file, `${id}-${i + 1}.png`, '专项截图编号不符')
      return { label: name, file, digest: sha256 }
    })
    const run = {
      ...meta,
      id,
      start: item?.start ?? meta.start,
      end: item?.end ?? meta.end,
      steps: shared ? ['本机分享页 → 添加批注 → 提交 → 列表定位'] : (item?.steps ?? []),
      events: [],
      instances: [],
      checks,
      shots,
      scope: record.environment,
      partial: true,
      issues: [
        ...(shared && record.consoleErrors?.length
          ? [{ label: '回环分享页', reason: '页面报错，请核对本机原始记录' }]
          : []),
        ...issues.map(({ step }) => ({ label: step, reason: '专项步骤中断，请核对本机原始记录' })),
        ...skipped.map(({ name, reason }) => ({ label: name, reason }))
      ],
      complete: false,
      status: '阻断'
    }
    if (!cleaned || record.issues.length) {
      blocked(run, '专项执行、清理或版本复核未完成')
      run.invalid = true
    } else if (checks.some(({ ok }) => ok === false)) {
      run.status = '失败'
    } else {
      blocked(run, '专项只覆盖部分预期，未验分支待补测')
    }
    return { dir: source, run }
  })
}

const batch = existsSync(path.join(source, 'batch.json'))
assert(batch !== existsSync(path.join(source, 'evidence.json')), '请指定单个批次或专项目录')
const entries = batch
  ? read(source, 'batch.json').map(batchEntry)
  : annotationEntries(read(source, 'evidence.json'))
assert(
  entries.length && new Set(entries.map(({ run }) => run.id)).size === entries.length,
  '无结果或重复编号'
)
const insideSource = (dir) => {
  const relative = path.relative(source, dir)
  return !path.isAbsolute(relative) && relative !== '..' && !relative.startsWith(`..${path.sep}`)
}
assert(!insideSource(path.resolve(output)), '不能写入原始证据目录')
mkdirSync(output, { recursive: true })
const root = realpathSync(output)
assert(!insideSource(root), '汇总目录与证据目录须分开')
const first = entries[0].run
const stageDir = directory(root, first.stage, true)
function image(dir, shot) {
  const content = bytes(dir, shot.file)
  assert.equal(digest(content), shot.digest, '截图摘要不匹配')
  return content
}

// Validate the entire batch before creating any result directory.
for (const { dir, run } of entries) {
  identity(run)
  assert(
    run.stage === first.stage && run.sha === first.sha && run.catalog === first.catalog,
    '同批阶段、提交或矩阵不一致'
  )
  assert(!existsSync(path.join(stageDir, run.id)), `${run.id} 已有结果，复跑请另建目录`)
  assert(
    [run.checks, run.steps, run.issues, run.events, run.shots].every(Array.isArray),
    '结果字段缺失'
  )
  assert(
    run.checks.every((c) => typeof c.ok === 'boolean' && c.label),
    '检查结果无效'
  )
  if (run.status === '通过') {
    assert(
      run.checks.length &&
        run.checks.every((c) => c.ok) &&
        run.shots.length &&
        run.complete === true &&
        !run.issues.length &&
        !run.block &&
        !run.invalid,
      '通过证据不完整'
    )
  }
  if (run.status === '失败') {
    assert(
      run.checks.some((c) => !c.ok),
      '失败缺少断言'
    )
  }
  for (const [index, shot] of run.shots.entries()) {
    if (batch) {
      assert.equal(shot.file, `${index + 1}.png`, '批次截图编号不符')
    }
    image(dir, shot)
  }
}
for (const { dir, run } of entries) {
  const dest = path.join(stageDir, run.id)
  assert(!existsSync(path.join(root, 'frozen.json')), '本轮已冻结，停止汇入')
  mkdirSync(dest)
  for (const [index, shot] of run.shots.entries()) {
    const file = `${index + 1}.png`
    writeFileSync(path.join(dest, file), image(dir, shot), { flag: 'wx' })
    shot.file = file
  }
  writeFileSync(path.join(dest, 'result.json'), JSON.stringify(run, null, 2), { flag: 'wx' })
  console.log(run.stage, run.id, run.status, run.block ?? '')
}
