import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import {
  buildUsageAudit,
  compareVersions,
  renderUsageAuditMarkdown,
  scanUsageIdentities
} from '../src/usage-audit.mjs'
import { readUsageReport } from '../src/usage-report.mjs'

const END = '2026-12-10'
let seq = 0

function row(user, install, version, at, event, attributes) {
  seq += 1
  return {
    id: `e${seq}`,
    at,
    install,
    ...(user === null ? {} : { user }),
    version,
    event,
    attributes
  }
}

const action = (user, install, version, day, actionId) =>
  row(user, install, version, `${day}T05:00:00.000Z`, 'bw_usage_action', { action_id: actionId })

async function auditOf(rows, end = END, start = '2026-01-01') {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'usage-audit-'))
  const byDay = new Map()
  for (const r of rows) {
    const day = r.at.slice(0, 10)
    byDay.set(day, [...(byDay.get(day) ?? []), r])
  }
  for (const [day, dayRows] of byDay) {
    const dir = path.join(root, 'usage-batches', day)
    await fs.mkdir(dir, { recursive: true })
    await fs.writeFile(
      path.join(dir, 'batch.ndjson'),
      `${dayRows.map((r) => JSON.stringify(r)).join('\n')}\n`
    )
  }
  const report = await readUsageReport(root, start, end, { profiles: true })
  const scan = await scanUsageIdentities(root, start, end)
  const audit = buildUsageAudit(report, scan, { end })
  await fs.rm(root, { recursive: true, force: true })
  return audit
}

function broadRows(user, install, version, day) {
  const ids = [
    'worktree.create',
    'session.continue',
    'workspace.board_view',
    'session.dictate',
    'terminal.command_save',
    'browser.tab_create',
    'browser.element_grab',
    'bot.create',
    'task.open',
    'review.open'
  ]
  return ids.map((id) => action(user, install, version, day, id))
}

test('version adoption tiers by each user last reported version', async (t) => {
  assert.ok(compareVersions('0.10.0', '0.7.2') > 0)
  assert.ok(compareVersions('0.7.2', '0.7.10') < 0)
  const rows = [
    ...broadRows('alice', 'i-a', '0.8.0', '2026-12-09'),
    action('alice', 'i-a', '0.8.0', '2026-12-09', 'worktree.create'),
    row('bob', 'i-b', '0.7.2', '2026-12-01T05:00:00.000Z', 'first_launch', {
      install_cohort: 'new'
    }),
    action('olduser', 'i-o', '0.7.2', '2026-11-01', 'worktree.create'),
    action('olduser', 'i-o', '0.7.2', '2026-11-02', 'session.continue')
  ]
  const audit = await auditOf(rows)
  t.assert.equal(audit.adoption.latestVersion, '0.8.0')
  t.assert.deepEqual(
    audit.adoption.onLatest.map((r) => r.user),
    ['alice']
  )
  t.assert.deepEqual(
    audit.adoption.onOlder.map((r) => r.user),
    ['olduser']
  )
  t.assert.deepEqual(
    audit.adoption.neverActive.map((r) => r.user),
    ['bob']
  )
  t.assert.equal(audit.adoption.neverActive[0].lastVersion, '0.7.2')
  t.assert.deepEqual(
    audit.silent.churned.map((r) => r.user),
    ['olduser']
  )
  // Explicit start after olduser activity: pre-window users must not resurface as never active.
  const windowed = await auditOf(rows, END, '2026-12-01')
  t.assert.equal(windowed.adoption.latestVersion, '0.8.0')
  t.assert.deepEqual(
    windowed.adoption.neverActive.map((r) => r.user),
    ['bob']
  )
  t.assert.deepEqual(windowed.silent.churned, [])
  t.assert.ok(!windowed.interviews.some((i) => i.user === 'olduser'))
})

test('installed-but-unused splits never active, zero feature and churned users', async (t) => {
  const audit = await auditOf([
    action('carol', 'i-c', '0.7.2', '2026-11-01', 'worktree.create'),
    action('carol', 'i-c', '0.7.2', '2026-11-01', 'session.continue'),
    row('dave', 'i-d', '0.8.0', '2026-12-08T05:00:00.000Z', 'meaningful_activity_day', {
      install_cohort: 'existing'
    }),
    row('erin', 'i-e', '0.8.0', '2026-12-08T05:00:00.000Z', 'first_launch', {
      install_cohort: 'new'
    })
  ])
  t.assert.deepEqual(
    audit.silent.neverActive.map((r) => r.user),
    ['erin']
  )
  t.assert.deepEqual(
    audit.silent.zeroFeatureActive.map((r) => r.user),
    ['dave']
  )
  t.assert.deepEqual(
    audit.silent.churned.map((r) => r.user),
    ['carol']
  )
  t.assert.equal(audit.silent.churned[0].featureCount, 2)
  t.assert.deepEqual(
    audit.coverage.focused.map((r) => r.user),
    ['carol']
  )
})

test('coverage tiers rank broad users above focused and features mark zero versus no data', async (t) => {
  const audit = await auditOf([
    ...broadRows('alice', 'i-a', '0.8.0', '2026-12-09'),
    action('alice', 'i-a', '0.8.0', '2026-12-10', 'worktree.create'),
    action('frank', 'i-f', '0.8.0', '2026-12-10', 'worktree.create'),
    row(null, 'i-ghost', '0.8.0', '2026-12-10T05:00:00.000Z', 'repo_added', {})
  ])
  t.assert.deepEqual(
    audit.coverage.broad.map((r) => r.user),
    ['alice']
  )
  t.assert.equal(audit.coverage.broad[0].featureCount, 10)
  t.assert.deepEqual(
    audit.coverage.focused.map((r) => r.user),
    ['frank']
  )
  const worktree = audit.features.used.find((f) => f.id === 'worktree.create')
  t.assert.equal(worktree.users, 2)
  t.assert.deepEqual(worktree.topUsers, [
    { user: 'alice', count: 2 },
    { user: 'frank', count: 1 }
  ])
  const repoAdd = audit.features.unused.find((f) => f.id === 'repo.add')
  t.assert.equal(repoAdd.status, '有事件但无具名用户')
  const noData = audit.features.unused.find((f) => f.id === 'host.connect')
  t.assert.equal(noData.status, '无数据')
  t.assert.ok(audit.features.used.every((f) => f.users >= 1))
})

test('interview list orders frustration, churn and onboarding before broad users', async (t) => {
  const audit = await auditOf([
    ...broadRows('alice', 'i-a', '0.8.0', '2026-12-09'),
    row('alice', 'i-a', '0.8.0', '2026-12-09T06:00:00.000Z', 'agent_error', {
      agent_kind: 'claude'
    }),
    row('alice', 'i-a', '0.8.0', '2026-12-10T06:00:00.000Z', 'agent_error', {
      agent_kind: 'claude'
    }),
    action('carol', 'i-c', '0.7.2', '2026-11-01', 'worktree.create'),
    row('erin', 'i-e', '0.8.0', '2026-12-08T05:00:00.000Z', 'first_launch', {
      install_cohort: 'new'
    })
  ])
  const themes = audit.interviews.map((i) => [i.user, i.theme])
  t.assert.deepEqual(themes[0], ['alice', '受挫点访谈'])
  t.assert.deepEqual(themes[1], ['carol', '流失回访'])
  t.assert.deepEqual(themes[2], ['erin', '上手障碍访谈'])
  t.assert.ok(
    audit.interviews.every((i, n) => n === 0 || audit.interviews[n - 1].priority <= i.priority)
  )
})

test('recommendations list recent active users who never used an adopted feature', async (t) => {
  const audit = await auditOf([
    action('alice', 'i-a', '0.8.0', '2026-12-09', 'worktree.create'),
    action('frank', 'i-f', '0.8.0', '2026-12-10', 'session.continue'),
    action('frank', 'i-f', '0.8.0', '2026-12-09', 'session.continue'),
    action('gina', 'i-g', '0.8.0', '2026-12-10', 'task.open'),
    row('bob', 'i-b', '0.8.0', '2026-12-08T05:00:00.000Z', 'first_launch', {
      install_cohort: 'new'
    })
  ])
  const worktree = audit.recommendations.find((r) => r.id === 'worktree.create')
  t.assert.deepEqual(
    worktree.candidates.map((c) => c.user),
    ['frank', 'gina']
  )
  t.assert.equal(worktree.candidates[0].activeDays, 2)
  t.assert.ok(!audit.recommendations.some((r) => r.candidates.some((c) => c.user === 'bob')))
  t.assert.ok(!audit.recommendations.some((r) => r.id === 'bot.create'))
  const markdown = renderUsageAuditMarkdown(audit)
  t.assert.ok(markdown.includes('## 5. 访谈优先级名单'))
  t.assert.ok(markdown.includes('frank'))
})
