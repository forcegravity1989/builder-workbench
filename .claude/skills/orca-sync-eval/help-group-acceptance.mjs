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
import { requireFixture } from './support.mjs'
import { runHelp, samePath, showWall, skipOnboarding, until } from './help-group-shell.mjs'

const version = 'v0.990'
const label = '验收权限夹具'
const goal = '本地验收核对目标'
const rel = `.bw/planning/${version}`
const area = (p) => p.locator('body')
const button = (p, name) => p.getByRole('button', { name, exact: true })
const parsePath = (id) => id.split('::').at(-1)
const fixture = (out) => {
  const w = path.join(out, 'cycle-fixture')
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
    cycleId: 'local-plan-fixture',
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
  doc.minutes = {
    consensus: ['本地固定纪要'],
    followups: [],
    confirmed: true,
    confirmedAt: '2026-10-01T12:00:00Z'
  }
  const raw = `${JSON.stringify(doc, null, 2)}\n`
  writeFileSync(path.join(w, rel, 'data.json'), raw)
  git(w, 'add', '-A')
  git(w, 'commit', '-m', 'Add isolated plan material')
  const rev = git(w, 'rev-parse', 'HEAD')
  const bare = path.join(out, 'remote.git')
  git(w, 'clone', '--bare', '.', bare)
  git(w, 'remote', 'add', 'origin', bare)
  git(w, 'fetch', 'origin')
  return { w, rev, doc, raw, bare }
}

function isolatedUserData(config, websocket) {
  const { userData } = config.M058 ?? {}
  const expected = path.resolve(config.output, 'profile')
  requireFixture(
    typeof userData === 'string' && path.isAbsolute(userData) && samePath(userData, expected),
    'M058.userData 必须是本轮证据目录下的 profile'
  )
  const portFile = path.join(expected, 'DevToolsActivePort')
  const profile = lstatSync(expected, { throwIfNoEntry: false })
  const portRecord = lstatSync(portFile, { throwIfNoEntry: false })
  requireFixture(
    profile?.isDirectory() &&
      !profile.isSymbolicLink() &&
      portRecord?.isFile() &&
      !portRecord.isSymbolicLink() &&
      portRecord.nlink === 1 &&
      samePath(realpathSync.native(portFile), portFile),
    'M058 需要实际的隔离 profile 目录及端口记录，路径不得经由链接'
  )
  const [port, socketPath] = readFileSync(portFile, 'utf8').trimEnd().split(/\r?\n/)
  requireFixture(
    port === String(config.port) &&
      socketPath?.startsWith('/devtools/browser/') &&
      websocket === `ws://127.0.0.1:${config.port}${socketPath}`,
    'M058 的隔离 profile 端口记录与本轮浏览器连接不符'
  )
  return expected
}

export const acceptancePermissions = (ctx) =>
  runHelp(ctx, 'M058', async ({ page, out, record, shot, setStep, config }) => {
    const userData = isolatedUserData(config, ctx.host.websocket)
    const cliPath = path.join(config.target, 'out/cli/index.js')
    requireFixture(existsSync(cliPath), '先为被测源码构建 CLI')
    const f = fixture(out)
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
    assert.ok(repo, '本地项目未登记')
    const prepared = await page.evaluate(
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
      { repoId: repo.id, version }
    )
    record('通过产品版本工作区服务准备夹具', prepared)
    const planId = prepared.steps.find((step) => step.workflow === 'plan').worktreeId
    const acceptId = prepared.steps.find((step) => step.workflow === 'acceptance').worktreeId
    assert.ok(planId && acceptId)
    const candidateRef = {
      repository: 'https://example.invalid/isolated-fixture.git',
      version,
      commit: f.rev
    }
    const acceptance = {
      schema_version: 3,
      version,
      cycleId: 'local-acceptance-fixture',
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
    writeFileSync(acceptFile, `${JSON.stringify(acceptance, null, 2)}\n`)
    record('本地合成材料', {
      repo: f.w,
      planId,
      acceptId,
      acceptance: acceptFile,
      planCommit: f.rev
    })
    record(
      '已刷新工作树登记',
      await page.evaluate(async (id) => {
        const s = window.__store.getState()
        await s.fetchWorktrees(id)
        return window.__store
          .getState()
          .worktreesByRepo[id].map((x) => ({ id: x.id, binding: x.workbenchVersionBinding }))
      }, repo.id)
    )
    const wall = await showWall(page)
    const open = wall.getByRole('button', { name: label, exact: true })
    const project = (await open.count()) ? open : wall.locator(`[title="${label}"]`).first()
    await project.click()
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
    const openAccept = async () => {
      await workflow(version, '验收')
      await page.getByRole('heading', { name: '版本验收', exact: true }).waitFor()
    }
    const env = {
      ...Object.fromEntries(
        Object.entries(process.env).filter(
          ([key]) => !/^ORCA_|TOKEN|API_?KEY|PASSWORD|CREDENTIAL|SECRET|PAIRING/i.test(key)
        )
      ),
      ORCA_USER_DATA_PATH: userData,
      ORCA_DEV_USER_DATA_PATH: userData,
      WORKBENCH_SHELL: '1'
    }
    const scope = [
      '--repo-id',
      repo.id,
      '--worktree-id',
      acceptId,
      '--host-id',
      'local',
      '--workflow',
      'acceptance',
      '--version',
      version,
      '--json'
    ]
    const cli = (action, args = []) =>
      execFileSync(process.execPath, [cliPath, 'bw', 'materials', action, ...scope, ...args], {
        cwd: parsePath(acceptId),
        env,
        encoding: 'utf8',
        timeout: 8500,
        stdio: ['ignore', 'pipe', 'pipe']
      })
    const disk = () => readFileSync(acceptFile, 'utf8')
    const modelSave = (change, refusal) => {
      const before = disk()
      const revision = `sha256:${createHash('sha256').update(before).digest('hex')}`
      const doc = JSON.parse(before)
      change(doc, revision)
      const input = path.join(out, 'model-incoming.json')
      writeFileSync(input, JSON.stringify(doc, null, 2))
      if (refusal) {
        let result
        try {
          cli('save', ['--expected-revision', revision, '--input', input])
        } catch (error) {
          result = [error.stdout, error.stderr].filter(Boolean).join('\n')
        }
        assert.ok(result, '模型写入应被拒绝')
        assert.match(result, /forbidden/)
        assert.match(result, refusal)
        assert.equal(disk(), before)
        return result
      }
      cli('save', ['--expected-revision', revision, '--input', input])
      return JSON.parse(disk())
    }
    setStep('真实模型 CLI 修改未确认的纪要正文')
    const updated = modelSave((doc) => {
      doc.minutes = { consensus: ['模型写入的普通纪要'], followups: [], confirmed: false }
    })
    assert.equal(updated.minutes.consensus[0], '模型写入的普通纪要')
    record('模型允许写入普通纪要且文件读回同值', updated.minutes)
    setStep('真实模型 CLI 不能改人工结论或确认')
    const refused = modelSave((doc, revision) => {
      doc.results[0].decision = {
        outcome: 'met',
        source: 'model-fixture',
        recordedAt: '2026-10-01T12:00:00Z',
        materialRevision: revision,
        reason: '模拟模型越权'
      }
      doc.minutes.confirmed = true
    }, /results\[local-goal\]\.decision/)
    assert.match(refused, /minutes\.confirmed/)
    record('模型写结论与纪要确认位均拒绝，文件字节不变', refused)
    setStep('人工在验收板选择结论和确认纪要')
    await openAccept()
    const verdict = page.getByRole('combobox', { name: 'G1 验收结论', exact: true })
    await verdict.waitFor({ timeout: 12000 })
    await verdict.selectOption('met')
    const decision = await until(
      () =>
        JSON.parse(disk()).results[0].decision?.outcome === 'met' &&
        JSON.parse(disk()).results[0].decision,
      9000
    )
    record('人工选择达成后独立读回', decision)
    await button(page, '标记人工确认').click()
    const edit = button(page, '编辑纪要')
    await until(() => edit.isDisabled(), 9000)
    const confirmed = await until(
      () => JSON.parse(disk()).minutes?.confirmed && JSON.parse(disk()).minutes,
      9000
    )
    record('人工确认写回且编辑禁用', confirmed)
    await shot(area(page), 'confirmed-minutes')
    const refusedBody = modelSave((doc) => {
      doc.minutes.consensus[0] = '模型尝试改写已确认纪要'
    }, /minutes\.confirmed/)
    record('已确认纪要正文也拒绝模型写入', refusedBody)
    await button(page, '已人工确认 · 撤销').click()
    await until(() => edit.isEnabled(), 9000)
    const revoked = await until(
      () => !JSON.parse(disk()).minutes?.confirmed && JSON.parse(disk()).minutes,
      9000
    )
    assert.equal(revoked.consensus[0], '模型写入的普通纪要')
    await edit.click()
    await page.getByRole('textbox', { name: '未归类共识第 1 点', exact: true }).waitFor()
    record('撤销后恢复编辑并保留正文', revoked)
    await shot(area(page), 'revoked-minutes')
    return '部分通过：普通纪要可由模型更新，人工结论和纪要确认位受保护，人工确认后冻结直至撤销。候选变化后的助手复查提示尚未验证。'
  })
