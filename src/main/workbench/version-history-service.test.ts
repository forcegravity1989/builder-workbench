import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { PlanningMaterial } from '../../shared/workbench/version-material'
import { createVersionHistoryService } from './version-history-service'

const scope = { repoId: 'registered-repo', worktreeId: 'acceptance-tree', hostId: 'local' }
let root: string
let adoptedCommit: string
let firstCommit: string
let unmergedCommit: string
let mergeCommit: string
let ffCommit: string
let rebaseCommit: string
let unknownCommit: string
let firstRevision: string
let ffMultiMaterialCommit: string
let ffMultiHeadCommit: string
let acceptanceFirstCommit: string
let acceptanceLatestCommit: string
let unrelatedCommit: string
const plan: PlanningMaterial = {
  schema_version: 3,
  version: 'v1',
  cycleId: 'first-cycle',
  summary: { progress: '原承诺', risks: '' },
  goals: [],
  tasks: []
}
const digest = (raw: Buffer) => `sha256:${createHash('sha256').update(raw).digest('hex')}`
const git = (args: string[]) => execFileSync('git', args, { cwd: root, stdio: 'pipe' })
const gitWithEnv = (args: string[], environment: NodeJS.ProcessEnv) =>
  execFileSync('git', args, {
    cwd: root,
    stdio: 'pipe',
    env: { ...process.env, ...environment }
  })
const commit = (message: string, path = '.bw/planning/v1/data.json') => {
  git(['add', path])
  git(['commit', '-m', message])
  return git(['rev-parse', 'HEAD']).toString().trim()
}
beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'bw-history-'))
  git(['init', '--initial-branch=adopted'])
  git(['config', 'user.name', 'Test'])
  git(['config', 'user.email', 'test@example.invalid'])
  git(['config', 'core.autocrlf', 'false'])
  mkdirSync(join(root, '.bw/planning/v1'), { recursive: true })
  const raw = Buffer.from(`${JSON.stringify(plan, null, 2).replace(/\n/g, '\r\n')}\r\n`)
  writeFileSync(join(root, '.bw/planning/v1/data.json'), raw)
  firstRevision = digest(raw)
  firstCommit = commit('first cycle')
  writeFileSync(
    join(root, '.bw/planning/v1/data.json'),
    JSON.stringify({ ...plan, cycleId: 'second-cycle' })
  )
  commit('second cycle')
  mkdirSync(join(root, '.bw/planning/legacy'), { recursive: true })
  writeFileSync(join(root, '.bw/planning/legacy/data.json'), '{"schema_version":2}')
  mkdirSync(join(root, '.bw/planning/template'), { recursive: true })
  writeFileSync(join(root, '.bw/planning/template/data.json'), JSON.stringify(plan))
  mkdirSync(join(root, '.bw/planning/unverified'), { recursive: true })
  writeFileSync(
    join(root, '.bw/planning/unverified/data.json'),
    JSON.stringify({ ...plan, version: 'unverified' })
  )
  git([
    'add',
    '.bw/planning/legacy/data.json',
    '.bw/planning/template/data.json',
    '.bw/planning/unverified/data.json'
  ])
  git(['commit', '-m', 'records requiring verification'])
  unknownCommit = git(['rev-parse', 'HEAD']).toString().trim()
  adoptedCommit = git(['rev-parse', 'HEAD']).toString().trim()
  git(['switch', '-c', 'unmerged'])
  writeFileSync(
    join(root, '.bw/planning/v1/data.json'),
    JSON.stringify({ ...plan, cycleId: 'unmerged-cycle' })
  )
  unmergedCommit = commit('unmerged draft')
  git(['switch', 'adopted'])
  // Intermediate commits of one round share its cycleId, like real autosaves.
  git(['switch', '-c', 'maintenance'])
  writeFileSync(
    join(root, '.bw/planning/v1/data.json'),
    JSON.stringify({ ...plan, cycleId: 'third-cycle', summary: { progress: '中间稿', risks: '' } })
  )
  commit('draft before review')
  writeFileSync(
    join(root, '.bw/planning/v1/data.json'),
    JSON.stringify({ ...plan, cycleId: 'third-cycle' })
  )
  commit('reviewed cycle')
  git(['switch', 'adopted'])
  git(['merge', '--no-ff', 'maintenance', '-m', 'adopt third cycle'])
  mergeCommit = git(['rev-parse', 'HEAD']).toString().trim()
  git(['switch', '-c', 'fast-forward'])
  writeFileSync(
    join(root, '.bw/planning/v1/data.json'),
    JSON.stringify({ ...plan, cycleId: 'fourth-cycle', summary: { progress: '中间稿', risks: '' } })
  )
  commit('ff intermediate draft')
  writeFileSync(
    join(root, '.bw/planning/v1/data.json'),
    JSON.stringify({ ...plan, cycleId: 'fourth-cycle' })
  )
  ffCommit = commit('ff adopted cycle')
  git(['switch', 'adopted'])
  git(['merge', '--ff-only', 'fast-forward'])
  git(['switch', '-c', 'rebased'])
  writeFileSync(
    join(root, '.bw/planning/v1/data.json'),
    JSON.stringify({ ...plan, cycleId: 'fifth-cycle', summary: { progress: '中间稿', risks: '' } })
  )
  commit('rebase intermediate draft')
  writeFileSync(
    join(root, '.bw/planning/v1/data.json'),
    JSON.stringify({ ...plan, cycleId: 'fifth-cycle' })
  )
  commit('rebase adopted cycle')
  git(['switch', 'adopted'])
  git(['commit', '--allow-empty', '-m', 'advance adopted baseline'])
  git(['switch', 'rebased'])
  git(['rebase', 'adopted'])
  rebaseCommit = git(['rev-parse', 'HEAD']).toString().trim()
  git(['switch', 'adopted'])
  git(['merge', '--ff-only', 'rebased'])
  adoptedCommit = rebaseCommit
  git(['switch', '-c', 'ff-multi'])
  writeFileSync(
    join(root, '.bw/planning/v1/data.json'),
    JSON.stringify({ ...plan, cycleId: 'sixth-cycle' })
  )
  ffMultiMaterialCommit = commit('ff-multi material')
  writeFileSync(join(root, 'README.md'), 'ff-multi head touches no material')
  git(['add', 'README.md'])
  git(['commit', '-m', 'ff-multi head'])
  ffMultiHeadCommit = git(['rev-parse', 'HEAD']).toString().trim()
  git(['switch', 'adopted'])
  git(['merge', '--ff-only', 'ff-multi'])
  adoptedCommit = ffMultiHeadCommit
  git(['switch', '-c', 'acceptance-history', unmergedCommit])
  const acceptance = {
    schema_version: 3,
    version: 'v1',
    cycleId: 'spanning-weeks',
    planRef: {
      kind: 'committed',
      version: 'v1',
      cycleId: plan.cycleId,
      revision: firstRevision,
      sourceCommit: firstCommit
    },
    preparedArtifacts: [],
    results: [{ goalId: 'g1', deliveries: [], readings: [], note: '', nextStep: '' }]
  }
  const acceptancePath = '.bw/planning/v1/acceptance.json'
  writeFileSync(join(root, acceptancePath), JSON.stringify(acceptance))
  acceptanceFirstCommit = commit('first acceptance week without round metadata', acceptancePath)
  writeFileSync(
    join(root, acceptancePath),
    JSON.stringify({
      ...acceptance,
      results: acceptance.results.map((result) => ({
        ...result,
        progress: '本周继续交付',
        rounds: [
          {
            id: 'r2',
            week: '2026-W43',
            kind: 'progress',
            snapshot: {
              goals: [{ goalId: 'g1', decision: 'pending', progress: '' }],
              issueNotes: {},
              issueMarks: {}
            }
          }
        ]
      }))
    })
  )
  acceptanceLatestCommit = commit('next acceptance week with the same cycle id', acceptancePath)
  git(['switch', '-c', 'unrelated-history', adoptedCommit])
  writeFileSync(
    join(root, '.bw/planning/v1/data.json'),
    JSON.stringify({ ...plan, cycleId: 'unrelated' })
  )
  unrelatedCommit = commit('unrelated branch material')
  git(['switch', 'adopted'])
}, 20_000)
afterAll(() => {
  if (root) {
    const target = resolve(root)
    if (dirname(target) !== resolve(tmpdir()) || !basename(target).startsWith('bw-history-')) {
      throw new Error('Unexpected test repository location')
    }
    // Why maxRetries: Windows git handle release lags, so the first rmdir can hit transient EPERM/EBUSY.
    rmSync(target, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
})

function service(cycleHead?: string, baselineCommit = adoptedCommit) {
  return createVersionHistoryService({
    async git(_scope, args) {
      return git(args)
    },
    async baseline() {
      return { ref: 'adopted', commit: baselineCommit }
    },
    async worktreeHead() {
      return cycleHead ?? git(['rev-parse', 'HEAD']).toString().trim()
    },
    async listPlanningDirs(_scope, commit) {
      return git(['ls-tree', '-z', '--name-only', `${commit}:.bw/planning`])
        .toString()
        .split('\0')
        .filter(Boolean)
    },
    async readDraft(draftScope, version) {
      expect(draftScope).toEqual({ ...scope, worktreeId: 'plan-tree' })
      expect(version).toBe('v1')
      const raw = readFileSync(join(root, '.bw/planning/v1/data.json'))
      return { document: JSON.parse(raw.toString()) as PlanningMaterial, revision: digest(raw) }
    }
  })
}

it('lists one record per cycle round across no-ff, ff and rebase history while preserving invalid candidates', async () => {
  const port = service()
  const planRef = {
    kind: 'committed' as const,
    version: 'v1',
    cycleId: 'first-cycle',
    revision: firstRevision,
    sourceCommit: firstCommit
  }
  const result = await port.readPlan({ scope, planRef })
  expect(result.document).toEqual(plan)
  expect(result.revision).toBe(firstRevision)
  expect(result.source).toEqual({
    kind: 'committed',
    sourceCommit: firstCommit,
    baselineRef: 'adopted',
    baselineCommit: adoptedCommit
  })
  const catalog = await port.list({ scope })
  // One record per round: the newest commit of a cycleId supersedes its
  // intermediates; no provider merge-proof filtering is involved.
  expect(catalog.records.map((record) => record.cycleId)).toEqual([
    'sixth-cycle',
    'fifth-cycle',
    'fourth-cycle',
    'third-cycle',
    'first-cycle',
    'second-cycle',
    'first-cycle'
  ])
  expect(catalog.records.slice(0, 4).map((record) => record.sourceCommit)).toEqual([
    ffMultiMaterialCommit,
    rebaseCommit,
    ffCommit,
    mergeCommit
  ])
  expect(catalog.problems).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ version: 'legacy', code: 'migration-required' }),
      expect.objectContaining({
        version: 'template',
        code: 'invalid-version',
        message: expect.stringContaining('.bw/planning/template/data.json')
      })
    ])
  )
  expect(catalog.problems).toHaveLength(2)
  const revisions = await port.list({ scope, version: 'v1', workflow: 'plan', allRevisions: true })
  expect(
    revisions.records.every((record) => record.version === 'v1' && record.workflow === 'plan')
  ).toBe(true)
  expect(
    revisions.records.filter((record) => record.cycleId === 'third-cycle').length
  ).toBeGreaterThan(1)
  expect(revisions.problems).toEqual([])
  const unverifiedRead = await port.read({
    scope,
    sourceCommit: unknownCommit,
    version: 'unverified',
    cycleId: 'first-cycle',
    workflow: 'plan'
  })
  expect(unverifiedRead.document.version).toBe('unverified')
  // An unmerged branch commit is readable: the file exists and parses, and
  // being reachable from trunk proves nothing about displaying it.
  const unmergedRaw = git(['show', `${unmergedCommit}:.bw/planning/v1/data.json`])
  const unmergedPlan = await port.readPlan({
    scope,
    planRef: {
      ...planRef,
      cycleId: 'unmerged-cycle',
      revision: digest(unmergedRaw),
      sourceCommit: unmergedCommit
    }
  })
  expect(unmergedPlan.document.cycleId).toBe('unmerged-cycle')
  // A missing material path is a missing source, not a format error.
  await expect(
    port.readPlan({ scope, planRef: { ...planRef, version: 'v9.9' } })
  ).rejects.toMatchObject({ code: 'history-unavailable' })
  await expect(
    port.readPlan({ scope, planRef: { ...planRef, cycleId: 'second-cycle' } })
  ).rejects.toMatchObject({ code: 'history-identity-mismatch' })
  await expect(
    port.readPlan({ scope, planRef: { ...planRef, revision: `sha256:${'0'.repeat(64)}` } })
  ).rejects.toMatchObject({ code: 'history-identity-mismatch' })
})

it('reads reachable trunk and cycle revisions without losing same-cycle weeks', async () => {
  const result = await service().read({
    scope,
    sourceCommit: ffMultiMaterialCommit,
    version: 'v1',
    cycleId: 'sixth-cycle',
    workflow: 'plan'
  })
  expect(result.document.cycleId).toBe('sixth-cycle')
  expect(result.sourceCommit).toBe(ffMultiMaterialCommit)
  const port = service(acceptanceLatestCommit)
  const catalog = await port.list({
    scope,
    source: 'cycle',
    version: 'v1',
    workflow: 'acceptance',
    allRevisions: true
  })
  expect(catalog.records.map((record) => record.sourceCommit)).toEqual([
    acceptanceLatestCommit,
    acceptanceFirstCommit
  ])
  expect(catalog.records.map((record) => record.cycleId)).toEqual([
    'spanning-weeks',
    'spanning-weeks'
  ])
  // Rounds are retired with the cross-week scenario: VersionHistorySource no
  // longer declares round metadata, while stored legacy fields remain readable
  // through the passthrough material schema.
  const collapsed = await port.list({
    scope,
    source: 'cycle',
    version: 'v1',
    workflow: 'acceptance'
  })
  expect(collapsed.records).toHaveLength(1)
  const request = {
    scope,
    source: 'cycle' as const,
    sourceCommit: acceptanceFirstCommit,
    version: 'v1',
    cycleId: 'spanning-weeks',
    workflow: 'acceptance' as const,
    expectedRevision: catalog.records[1].revision
  }
  expect((await port.read(request)).document).toMatchObject({ cycleId: 'spanning-weeks' })
  expect((await port.read({ ...request, source: 'trunk' })).document).toMatchObject({
    cycleId: 'spanning-weeks'
  })
  await expect(port.read({ ...request, expectedRevision: firstRevision })).rejects.toMatchObject({
    code: 'history-identity-mismatch'
  })
  await expect(port.read({ ...request, cycleId: 'different-cycle' })).rejects.toMatchObject({
    code: 'history-identity-mismatch'
  })
  expect(
    (
      await port.read({
        scope,
        source: 'cycle',
        sourceCommit: unrelatedCommit,
        version: 'v1',
        cycleId: 'unrelated',
        workflow: 'plan'
      })
    ).document.cycleId
  ).toBe('unrelated')
  expect(
    (
      await port.read({
        scope,
        source: 'cycle',
        sourceCommit: ffMultiMaterialCommit,
        version: 'v1',
        cycleId: 'sixth-cycle',
        workflow: 'plan'
      })
    ).document.cycleId
  ).toBe('sixth-cycle')
  expect((await port.list({ scope, workflow: 'acceptance', allRevisions: true })).records).toEqual(
    []
  )
  const current = await port.list({
    scope,
    source: 'cycle',
    currentOnly: true,
    version: 'v1',
    workflow: 'acceptance'
  })
  expect(current.records).toHaveLength(1)
  expect(current.records[0].sourceCommit).toBe(acceptanceLatestCommit)
  expect(current.problems).toEqual([])
  const entryTimes = await port.listPlanEntryTimes({ scope, baselineCommit: adoptedCommit })
  expect(entryTimes.v1).toBe(
    Date.parse(git(['show', '-s', '--format=%cI', firstCommit]).toString().trim())
  )
  await expect(port.listPlanEntryTimes({ scope, baselineCommit: firstCommit })).resolves.toEqual({})
})

it('lists version folders from data.json committed on the cycle branch itself', async () => {
  const port = createVersionHistoryService({
    async git(_scope, args) {
      return git(args)
    },
    async baseline() {
      return { ref: 'adopted', commit: adoptedCommit }
    },
    async worktreeHead() {
      return git(['rev-parse', 'HEAD']).toString().trim()
    },
    async listPlanningDirs(_scope, commit) {
      return git(['ls-tree', '-z', '--name-only', `${commit}:.bw/planning`])
        .toString()
        .split('\0')
        .filter(Boolean)
    },
    async readDraft() {
      return null
    }
  })
  const catalog = await port.listTreePlans({ scope })
  expect(catalog.head).toBe(adoptedCommit)
  const current = catalog.plans.find((item) => item.version === 'v1')
  expect(current).toMatchObject({
    version: 'v1',
    cycleId: 'sixth-cycle',
    sourceCommit: adoptedCommit,
    workflow: 'plan'
  })
  expect(catalog.plans.some((item) => item.version === 'template')).toBe(false)
  // 合规目录即候选；格式/身份问题目录不静默消失（缺 data.json 的目录静默跳过）。
  expect(catalog.plans.map((item) => item.version)).toEqual(
    expect.arrayContaining(['v1', 'unverified'])
  )
  expect(catalog.problems.map((item) => item.version)).toEqual(
    expect.arrayContaining(['legacy', 'template'])
  )
  const loaded = await port.readPlan({
    scope,
    planRef: {
      kind: 'committed',
      version: 'v1',
      cycleId: current!.cycleId,
      revision: current!.revision,
      sourceCommit: current!.sourceCommit
    }
  })
  expect(loaded.document.cycleId).toBe('sixth-cycle')
})

it('preserves raw Git paths containing quotes, backslashes and newlines as problems', async () => {
  const paths = ['v"broken', 'v\\broken', 'v\nbroken'].map(
    (version) => `.bw/planning/${version}/data.json`
  )
  const port = createVersionHistoryService({
    async baseline() {
      return { ref: 'adopted', commit: adoptedCommit }
    },
    async worktreeHead() {
      return adoptedCommit
    },
    async listPlanningDirs() {
      return []
    },
    async git(_scope, args) {
      if (args[0] === 'ls-tree' || args[0] === 'show') {
        return Buffer.from('')
      }
      expect(args).toContain('-z')
      return Buffer.from(`${adoptedCommit}\0${'2026-09-25T00:00:00Z'}\0\n${paths.join('\0')}\0`)
    },
    async readDraft() {
      return null
    }
  })
  const catalog = await port.list({ scope })
  expect(catalog.records).toEqual([])
  expect(catalog.problems).toHaveLength(3)
  for (const [index, path] of paths.entries()) {
    expect(catalog.problems[index]).toMatchObject({
      sourceCommit: adoptedCommit,
      workflow: 'plan',
      code: 'invalid-version',
      message: expect.stringContaining(path)
    })
  }
})

it('keeps a draft source explicit and rejects a changed draft revision', async () => {
  const raw = readFileSync(join(root, '.bw/planning/v1/data.json'))
  const planRef = {
    kind: 'draft' as const,
    version: 'v1',
    cycleId: 'sixth-cycle',
    revision: digest(raw),
    sourceHostId: 'local',
    sourceWorktreeId: 'plan-tree'
  }
  const result = await service().readPlan({ scope, planRef })
  expect(result.source).toEqual({
    kind: 'draft',
    sourceHostId: 'local',
    sourceWorktreeId: 'plan-tree'
  })
  await expect(
    service().readPlan({ scope, planRef: { ...planRef, revision: firstRevision } })
  ).rejects.toMatchObject({ code: 'history-identity-mismatch' })
})

it('reads a committed plan from a cycle branch HEAD that diverged from the adopted baseline', async () => {
  // 真实周五旅程：验收分支自有提交（或同步产生的 merge 提交）使 HEAD 领先/偏离
  // 基线——自有分支上的计划必须可读，「已合入基线」不再是读取前提。
  git(['switch', 'unmerged'])
  try {
    const port = service()
    const catalog = await port.listTreePlans({ scope })
    expect(catalog.head).toBe(unmergedCommit)
    const current = catalog.plans.find((item) => item.version === 'v1')
    expect(current).toMatchObject({ cycleId: 'unmerged-cycle', sourceCommit: unmergedCommit })
    const planRef = {
      kind: 'committed' as const,
      version: 'v1',
      cycleId: current!.cycleId,
      revision: current!.revision,
      sourceCommit: current!.sourceCommit
    }
    // Even an exact revision at HEAD cannot prove what the missing source contained.
    await expect(
      port.readPlan({ scope, planRef: { ...planRef, sourceCommit: 'e'.repeat(40) } })
    ).rejects.toMatchObject({ code: 'history-unavailable' })
    const loaded = await port.readPlan({ scope, planRef })
    expect(loaded.document.cycleId).toBe('unmerged-cycle')
  } finally {
    git(['switch', 'adopted'])
  }

  {
    const baselineBefore = adoptedCommit
    const planPath = '.bw/planning/v1.7/data.json'
    const sideAddedAt = '2026-11-16T12:08:27Z'
    git(['switch', '-c', 'side-added-version', baselineBefore])
    mkdirSync(join(root, '.bw/planning/v1.7'), { recursive: true })
    writeFileSync(
      join(root, planPath),
      JSON.stringify({ ...plan, version: 'v1.7', cycleId: 'side-added-cycle' })
    )
    git(['add', planPath])
    gitWithEnv(['commit', '-m', 'add side-branch version'], {
      GIT_AUTHOR_DATE: sideAddedAt,
      GIT_COMMITTER_DATE: sideAddedAt
    })
    const sideAddedCommit = git(['rev-parse', 'HEAD']).toString().trim()
    git(['switch', 'adopted'])
    git(['merge', '--no-ff', 'side-added-version', '-m', 'adopt side-branch version'])
    const mergedBaseline = git(['rev-parse', 'HEAD']).toString().trim()

    const entryTimes = await service(undefined, mergedBaseline).listPlanEntryTimes({
      scope,
      baselineCommit: mergedBaseline
    })
    expect(entryTimes['v1.7']).toBe(Date.parse(sideAddedAt))
    expect(entryTimes['v1.7']).toBe(
      Date.parse(git(['show', '-s', '--format=%cI', sideAddedCommit]).toString().trim())
    )
  }
})
