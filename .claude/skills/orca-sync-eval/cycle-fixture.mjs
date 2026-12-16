import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { showWall, skipOnboarding } from './help-group-shell.mjs'
import { requireFixture } from './support.mjs'

export const version = 'v0.990'
export const alternate = 'v0.991'
export const olderGoal = '另一版本隔离目标'
const label = 'Cycle 1090 Fixture'
const goal = '本地验收核对目标'
export const rel = `.bw/planning/${version}`
export const button = (p, name) => p.getByRole('button', { name, exact: true })
export const parsePath = (id) => id.split('::').at(-1)
const fixture = (out, forDrafts) => {
  const w = path.join(out, `cycle-fixture-${path.basename(out).slice(-6)}`)
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !/^GIT_/i.test(name))
  )
  env.GIT_CONFIG_GLOBAL = path.join(out, 'empty.gitconfig')
  env.GIT_CONFIG_NOSYSTEM = '1'
  writeFileSync(env.GIT_CONFIG_GLOBAL, '')
  const git = (cwd, ...args) =>
    execFileSync('git', ['-c', 'commit.gpgsign=false', ...args], {
      cwd,
      env,
      encoding: 'utf8',
      timeout: 10000
    }).trim()
  mkdirSync(path.join(w, rel), { recursive: true })
  git(w, 'init', '--initial-branch=main', '--template=')
  git(w, 'config', 'user.name', 'Isolated Cycle')
  git(w, 'config', 'user.email', 'cycle@test.invalid')
  git(w, 'config', 'core.autocrlf', 'false')
  writeFileSync(path.join(w, '.bw/project.toml'), `name = "${label}"\n`)
  const doc = {
    schema_version: 3,
    version,
    cycleId: 'local-plan-1090',
    summary: { progress: '', risks: '' },
    goals: [
      {
        goalId: 'local-goal',
        title: goal,
        owner: 'Test',
        deliverable: '隔离材料',
        acceptance: '核对本地结果',
        metricTargets: []
      }
    ],
    tasks: []
  }
  // The first-entry card requires an empty plan, including the absence of minutes.
  const emptyPlan = { ...doc, goals: [] }
  doc.minutes = {
    consensus: ['本地固定纪要'],
    followups: [],
    confirmed: true,
    confirmedAt: '2026-10-01T12:00:00Z'
  }
  const alternateRel = `.bw/planning/${alternate}`
  mkdirSync(path.join(w, alternateRel), { recursive: true })
  writeFileSync(
    path.join(w, alternateRel, 'data.json'),
    `${JSON.stringify(
      {
        ...doc,
        version: alternate,
        cycleId: 'local-plan-1090-alt',
        goals: [{ ...doc.goals[0], goalId: 'alternate-goal', title: olderGoal }],
        minutes: { ...doc.minutes, consensus: ['另一版本隔离纪要'] }
      },
      null,
      2
    )}\n`
  )
  const raw = `${JSON.stringify(doc, null, 2)}\n`
  writeFileSync(path.join(w, rel, 'data.json'), forDrafts ? JSON.stringify(emptyPlan) : raw)
  git(w, 'add', '-A')
  git(w, 'commit', '-m', 'Add isolated plan material')
  const rev = git(w, 'rev-parse', 'HEAD')
  const bare = path.join(out, 'remote.git')
  git(w, 'clone', '--bare', '.', bare)
  git(w, 'remote', 'add', 'origin', bare)
  git(w, 'fetch', 'origin')
  return { w, rev, doc, raw }
}

export async function prepareCycle(
  { config, page, step: setStep, event: record },
  { forDrafts = false, needsAlternate = false } = {}
) {
  const out = mkdtempSync(path.resolve(config.output, 'cycle-'))
  const f = fixture(out, forDrafts)
  setStep('登记隔离项目并初始化流程工作树')
  await skipOnboarding(page)
  mkdirSync(path.join(out, 'worktrees'))
  await page.evaluate(
    (workspaceDir) => window.__store.getState().updateSettings({ workspaceDir }),
    path.join(out, 'worktrees')
  )
  const repo = await page.evaluate(async (fixture) => {
    const s = window.__store.getState()
    await s.addRepoPath(fixture)
    const normalized = (str) => str.replaceAll('\\', '/').toLowerCase()
    return window.__store.getState().repos.find((x) => normalized(x.path) === normalized(fixture))
  }, f.w)
  requireFixture(repo, '本地项目未登记')
  const prepareVersion = (requestedVersion) =>
    page.evaluate(
      async ({ repoId, version }) => {
        const response = await window.api.runtime.call({
          method: 'workbench.versionWorkspace.prepare',
          params: { repoId, hostId: 'local', version }
        })
        if (!response.ok || !response.result?.ok) {
          throw new Error(JSON.stringify(response))
        }
        return response.result.value
      },
      { repoId: repo.id, version: requestedVersion }
    )
  const prepared = await prepareVersion(version)
  record('通过产品版本工作区服务准备夹具', prepared)
  const planId = prepared.steps.find((step) => step.workflow === 'plan')?.worktreeId
  const acceptId = prepared.steps.find((step) => step.workflow === 'acceptance')?.worktreeId
  requireFixture(planId && acceptId, '版本工作树准备不完整')
  for (const id of [planId, acceptId]) {
    const relative = path.relative(path.join(out, 'worktrees'), parsePath(id))
    requireFixture(
      relative && !relative.startsWith('..') && !path.isAbsolute(relative),
      '版本工作树必须位于本轮隔离目录'
    )
  }
  const candidateRef = {
    repository: 'http://127.0.0.1:35991/local-fixture.git',
    version,
    commit: f.rev
  }
  const acceptance = {
    schema_version: 3,
    version,
    cycleId: 'local-acceptance-1090',
    planRef: {
      kind: 'committed',
      version,
      cycleId: f.doc.cycleId,
      revision: `sha256:${createHash('sha256').update(f.raw).digest('hex')}`,
      sourceCommit: f.rev
    },
    candidateRef,
    preparedArtifacts: [],
    results: [{ goalId: 'local-goal', readings: [], note: '', nextStep: '' }]
  }
  const acceptFile = path.join(parsePath(acceptId), rel, 'acceptance.json')
  mkdirSync(path.dirname(acceptFile), { recursive: true })
  if (!forDrafts) {
    writeFileSync(acceptFile, `${JSON.stringify(acceptance, null, 2)}\n`)
  }
  record('本地合成材料', { repo: f.w, planId, acceptId, acceptance: acceptFile, planCommit: f.rev })
  if (needsAlternate) {
    const altPrepared = await prepareVersion(alternate)
    record(
      '已准备第二个版本工作区',
      altPrepared.steps.map(({ workflow, worktreeId }) => ({ workflow, worktreeId }))
    )
  }
  await page.evaluate(async (id) => window.__store.getState().fetchWorktrees(id), repo.id)
  const wall = await showWall(page)
  const open = wall.getByRole('button', { name: label, exact: true })
  const target = (await open.count()) ? open : wall.locator(`[title="${label}"]`).first()
  await target.click()
  const versions = button(page, '版本工作区')
  if (await versions.isVisible()) {
    await versions.click()
  }
  const workflow = async (version, kind) => {
    const expander = button(page, `${version} 展开或收起`)
    await expander.waitFor()
    if ((await expander.getAttribute('aria-expanded')) !== 'true') {
      await expander.click()
    }
    const group = expander.locator('xpath=ancestor::div[contains(@class,"wb-version-group")][1]')
    await group.getByRole('button', { name: kind, exact: true }).click()
  }
  const openPlan = async (v = version) => {
    await workflow(v, '计划')
    await page.getByRole('heading', { name: '版本计划', exact: true }).waitFor()
  }
  const openAccept = async () => {
    await workflow(version, '验收')
    await page.getByRole('heading', { name: '版本验收', exact: true }).waitFor()
  }
  return { out, f, repo, planId, acceptId, acceptFile, acceptance, openPlan, openAccept }
}
