import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import test from 'node:test'
import { loadConfig } from '../src/config.mjs'
import { startTestServer, updateRequest, writeRequest } from './helpers.mjs'

test('project publication uses device authentication across devices, preserving single-file revisions', async (t) => {
  const projectDir = await mkdtemp(join(tmpdir(), 'bw-projects-'))
  t.after(() => rm(projectDir, { recursive: true, force: true }))
  const { projectDir: enabled } = loadConfig({ BW_SHARE_PROJECTS_DIR: projectDir })
  const server = await startTestServer({ projectDir: enabled, uploadToken: 'static' })
  t.after(() => server.close())
  const enroll = async (endpoint = 'client-tokens') => {
    const response = await fetch(`${server.base}/api/${endpoint}`, {
      method: 'POST',
      headers: { 'x-enroll-key': server.config.enrollKey }
    })
    assert.equal(response.status, 201)
    return { 'x-upload-token': (await response.json()).token }
  }
  const alice = await enroll()
  const bob = await enroll()
  const id = randomUUID()
  const base = `${server.base}/api/projects/`
  const url = base + id
  const name = 'MaaS'
  const manifest = {
    schema_version: 1,
    name,
    repositories: ['github.com/a/web', 'github.com/a/server']
  }
  const prepare = (headers) => updateRequest(url, manifest, headers)
  assert.equal((await fetch(url)).status, 401)
  assert.equal((await prepare({ 'x-upload-token': 'static' })).status, 401)
  assert.equal((await prepare(await enroll('usage-client-tokens'))).status, 401)
  assert.equal((await prepare(alice)).status, 200)
  assert.equal((await prepare(bob)).status, 200)
  assert.equal((await (await fetch(url, { headers: bob })).json()).revision, null)
  const files = { '.bw/repositories.json': JSON.stringify(manifest) }
  const body = { base: null, operationId: randomUUID(), files, author: '张三' }
  assert.equal((await writeRequest(url, body, { cookie: 'user=alice' })).status, 401)
  assert.equal(
    (await writeRequest(url, { ...body, files: { ...files, '../secret': 'bad' } }, alice)).status,
    400
  )
  const first = await writeRequest(url, body, alice)
  assert.equal(first.status, 200)
  const { revision, files: written, current } = await first.json()
  assert.deepEqual(written, files)
  assert.equal(current, revision)
  assert.match(revision, /^[a-f0-9]{40}$/)
  assert.equal((await (await writeRequest(url, body, alice)).json()).revision, revision)
  assert.equal((await writeRequest(url, { ...body, operationId: randomUUID() }, alice)).status, 409)
  const read = await (await fetch(url, { headers: bob })).json()
  assert.equal(Object.hasOwn(read, 'canWrite'), false)
  assert.deepEqual(read.files, files)
  assert.equal((await fetch(`${base}mine`, { headers: bob })).status, 400)
  assert.equal((await fetch(`${url}?revision=${'0'.repeat(40)}`, { headers: bob })).status, 404)
  const manifestPath = '.bw/repositories.json'
  const version = 'v1.0 团队版'
  const planPath = `.bw/planning/${version}/data.json`
  const acceptancePath = `.bw/planning/${version}/acceptance.json`
  const send = (base, files, operationId = randomUUID()) =>
    writeRequest(url, { base, files, operationId, author: 'installation-2' }, bob)
  const fetchRevision = async (revision) =>
    (await fetch(`${url}?revision=${revision}`, { headers: bob })).json()
  const advance = async (base, edit) => {
    const response = await send(base, edit)
    assert.equal(response.status, 200)
    return (await response.json()).revision
  }
  const nextRepositories = ['github.com/a/server', 'github.com/a/tool', 'github.com/a/web']
  const nextManifest = JSON.stringify({ schema_version: 1, name, repositories: nextRepositories })
  const updated = await advance(revision, { [manifestPath]: nextManifest })
  assert.equal((await fetchRevision(revision)).files[manifestPath], files[manifestPath])
  const inventory = (repositories) => ({
    [manifestPath]: JSON.stringify({ ...manifest, repositories })
  })
  assert.equal((await send(updated, inventory([nextRepositories[0]]))).status, 400)
  const recover = async (repositories, headers) =>
    (await updateRequest(base + randomUUID(), { ...manifest, repositories }, headers)).json()
  assert.equal((await recover(nextRepositories, alice)).id, id)
  assert.equal((await recover(['github.com/A/Server', ...nextRepositories.slice(1)], bob)).id, id)
  assert.equal(
    (
      await recover(
        nextRepositories.map((key) => key.toUpperCase()),
        bob
      )
    ).id,
    id
  )
  assert.equal((await recover([...nextRepositories, 'github.com/a/docs'], bob)).id, id)
  assert.equal((await updateRequest(base + randomUUID(), manifest, bob)).status, 409)
  assert.equal((await prepare(alice)).status, 200)
  const otherRepositories = ['github.com/b/server', 'github.com/b/web']
  const other = (await recover(otherRepositories, bob)).id
  assert.notEqual(other, id)
  const plan = {
    schema_version: 3,
    version,
    cycleId: 'cycle-plan',
    summary: { progress: '', risks: '' },
    goals: [{ goalId: 'G1', title: '共同目标', metricTargets: [] }],
    tasks: []
  }
  const raw = `${JSON.stringify(plan, null, 2)}\n`
  const publishedPlan = await advance(updated, { [planPath]: raw })
  const planRef = {
    kind: 'committed',
    version,
    cycleId: plan.cycleId,
    sourceCommit: publishedPlan,
    revision: `sha256:${createHash('sha256').update(raw).digest('hex')}`
  }
  const acceptance = {
    schema_version: 3,
    version,
    cycleId: 'cycle-acceptance',
    planRef,
    preparedArtifacts: [],
    taskSnapshot: [
      {
        kind: 'ready',
        iid: 32,
        title: '修复',
        state: 'closed',
        readAt: new Date().toISOString(),
        reference: {
          number: 32,
          provider: 'github',
          repository: nextRepositories[0],
          goalId: 'G1'
        },
        url: 'https://github.com:8443/a/server/issues/32',
        source: { kind: 'task-source', provider: 'github', hostId: 'local', projectId: 'server' }
      }
    ],
    results: [{ goalId: 'G1', readings: [], note: '已核实', nextStep: '' }]
  }
  for (const invalid of [
    { ...planRef, cycleId: 'other' },
    { ...planRef, revision: `sha256:${'0'.repeat(64)}` },
    { ...planRef, sourceCommit: revision },
    { ...planRef, kind: 'draft' }
  ]) {
    assert.equal(
      (
        await send(publishedPlan, {
          [acceptancePath]: JSON.stringify({ ...acceptance, planRef: invalid })
        })
      ).status,
      400
    )
  }
  assert.equal(
    (
      await send(publishedPlan, {
        [planPath]: JSON.stringify({ ...plan, privateKey: 'unexpected' })
      })
    ).status,
    400
  )
  assert.equal(
    (await send(publishedPlan, { '.bw/project.toml': 'name = "项目"\ntoken = "unexpected"' }))
      .status,
    400
  )
  const rawAcceptance = JSON.stringify(acceptance)
  const accepted = await advance(publishedPlan, { [acceptancePath]: rawAcceptance })
  const amended = await advance(accepted, { [planPath]: raw.replace('共同目标', '新目标') })
  assert.equal((await send(amended, { [acceptancePath]: rawAcceptance })).status, 400)
  const charter = await advance(amended, { '.bw/project.toml': 'name = "项目"\n' })
  const definitions = '.bw/metrics.toml'
  const snapshot = '.bw/metrics/snapshots/project.json'
  const config =
    'schema_version = 2\n[[lagging]]\nname="count"\ndef="total"\ncollect={kind="script",run=["python","collect.py"],retro=true}\n'
  const readings = JSON.stringify({
    schema: 'bw/metrics-snapshot/v1',
    sourceDomain: 'project',
    timezone: 'UTC',
    generatedAt: new Date().toISOString(),
    metrics: []
  })
  assert.equal((await send(charter, { [snapshot]: readings })).status, 400)
  assert.equal(
    (await send(charter, { [definitions]: config, '.bw/scripts/collect.py': 'pass' })).status,
    400
  )
  const northStar = config.replace('[[lagging]]', '[north_star]')
  assert.equal(
    (await send(charter, { [definitions]: 'schema_version=2\n[north_star]\n' })).status,
    400
  )
  const inline =
    'schema_version=2\nnorth_star={name="count",def="total",collect={kind="script",run=["python","collect.py"],retro=true}}'
  const initialMetric = await advance(charter, { [definitions]: inline })
  const firstMetric = await advance(initialMetric, { [definitions]: northStar })
  assert.equal((await fetchRevision(firstMetric)).files[definitions], northStar)
  const metrics = await advance(firstMetric, { [definitions]: config, [snapshot]: readings })
  assert.equal((await fetchRevision(metrics)).files[snapshot], readings)
  const changed = await advance(metrics, {
    '.bw/milestones.json': JSON.stringify({ schema_version: 4, milestones: [], features: [] })
  })
  const later = await fetchRevision(changed)
  assert.equal(later.files[acceptancePath], rawAcceptance)
  assert.equal(later.fileRevisions[planPath].revision, amended)
  assert.deepEqual(later.fileRevisions[acceptancePath], {
    revision: accepted,
    publishedAt: (await fetchRevision(accepted)).publishedAt
  })
  assert.equal((await fetchRevision(publishedPlan)).files[planPath], raw)
  assert.equal((await (await writeRequest(url, body, alice)).json()).current, changed)
  assert.equal((await send(changed, files, body.operationId)).status, 409)
  const progressSource = {
    version,
    cycleId: acceptance.cycleId,
    // Local-only prior acceptance, never published to this server.
    sourceCommit: 'a'.repeat(40),
    revision: `sha256:${createHash('sha256').update(rawAcceptance).digest('hex')}`
  }
  const nextPlan = {
    ...plan,
    version: 'v2.0',
    cycleId: 'next-cycle',
    summary: { ...plan.summary, progressSource }
  }
  const planned = await advance(changed, {
    '.bw/planning/v2.0/data.json': JSON.stringify(nextPlan)
  })
  const reduced = inventory(nextRepositories.slice(1))
  assert.equal((await send(planned, { ...reduced, [planPath]: raw })).status, 400)
  const removed = await advance(planned, reduced)
  assert.equal((await send(planned, files)).status, 409)
  const mixed = inventory(['github.com/a/web', 'github.com/a/docs'])
  const replaced = await advance(removed, mixed)
  const after = await fetchRevision(replaced)
  assert.equal(after.files[manifestPath], mixed[manifestPath])
  assert.equal(after.files[acceptancePath], rawAcceptance)
  assert.equal(after.fileRevisions[planPath].revision, amended)
  assert.equal((await fetchRevision(accepted)).files[manifestPath], nextManifest)

  // Only the selected file becomes visible, even on first share.
  const otherUrl = base + other
  const publish = (base, files) =>
    writeRequest(otherUrl, { base, files, operationId: randomUUID() }, bob)
  const initial = {
    [manifestPath]: JSON.stringify({ ...manifest, repositories: otherRepositories })
  }
  assert.equal((await publish(null, { ...initial, [planPath]: raw })).status, 400)
  assert.equal((await (await fetch(otherUrl, { headers: alice })).json()).revision, null)
  const { revision: prepared } = await (await publish(null, initial)).json()
  const shared = await (await fetch(otherUrl, { headers: alice })).json()
  assert.deepEqual(shared.files, initial)
  const overlap = inventory(['github.com/a/web', otherRepositories[0]])
  assert.equal((await send(replaced, overlap)).status, 409)
  assert.equal((await publish(prepared, { [acceptancePath]: rawAcceptance })).status, 400)
  const { revision: selected } = await (await publish(prepared, { [planPath]: raw })).json()
  const pinned = {
    ...acceptance,
    taskSnapshot: [],
    planRef: { ...planRef, sourceCommit: selected }
  }
  assert.equal(
    (
      await publish(selected, {
        [acceptancePath]: JSON.stringify({ ...pinned, taskSnapshot: undefined })
      })
    ).status,
    400
  )
  assert.equal((await publish(selected, { [acceptancePath]: JSON.stringify(pinned) })).status, 200)
  const formal = await (await fetch(otherUrl, { headers: alice })).json()
  const released = inventory([...otherRepositories, nextRepositories[0]])
  assert.equal((await publish(formal.revision, released)).status, 200)
  assert.equal((await send(replaced, files)).status, 409)
  const legacy = ['codehub.example.com:2222/org/app', 'codehub.example.com:2222/org/lib']
  const normalized = ['codehub.example.com/org/app', 'codehub.example.com/org/lib']
  const prior = await recover(legacy, alice)
  const legacyManifest = JSON.stringify({ ...manifest, repositories: legacy })
  const legacyWrite = await writeRequest(
    base + prior.id,
    { base: null, operationId: randomUUID(), files: { [manifestPath]: legacyManifest } },
    alice
  )
  assert.equal(legacyWrite.status, 200)
  const restored = await recover(normalized, bob)
  assert.equal(restored.id, prior.id)
  assert.deepEqual(JSON.parse(restored.files[manifestPath]).repositories, normalized)
  const priorUrl = base + prior.id
  const priorRead = await (await fetch(priorUrl, { headers: alice })).json()
  assert.deepEqual(JSON.parse(priorRead.files[manifestPath]).repositories, normalized)
  const expanded = [...normalized, 'codehub.example.com/org/tool']
  const expandedFile = JSON.stringify({ ...manifest, repositories: expanded })
  const addition = await writeRequest(
    priorUrl,
    {
      base: priorRead.revision,
      operationId: randomUUID(),
      files: { [manifestPath]: expandedFile }
    },
    bob
  )
  assert.equal(addition.status, 200)
  assert.equal((await addition.json()).files[manifestPath], expandedFile)
  assert.equal((await recover(expanded, alice)).id, prior.id)
  assert.equal(
    (
      await updateRequest(
        base + randomUUID(),
        { ...manifest, repositories: [legacy[0], normalized[0]] },
        bob
      )
    ).status,
    409
  )
  assert.deepEqual(formal.files, {
    ...initial,
    [planPath]: raw,
    [acceptancePath]: JSON.stringify(pinned)
  })
})
