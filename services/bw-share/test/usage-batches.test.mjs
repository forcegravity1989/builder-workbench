import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import test from 'node:test'
import { startTestServer, writeRequest } from './helpers.mjs'

test('device uploads only store allowed usage fields and retries reuse the same private file', async (t) => {
  const server = await startTestServer()
  t.after(() => server.close())
  const url = `${server.base}/api/usage-batches`
  const at = new Date().toISOString()
  const batch = [
    {
      id: 'action',
      at,
      install: 'install',
      user: 'Demo',
      version: '1',
      event: 'bw_usage_action',
      attributes: { action_id: 'worktree.create' }
    }
  ]
  assert.equal((await writeRequest(url, batch)).status, 401)
  const { token } = await server.usageTokens.issue()
  const headers = { 'x-upload-token': token }
  assert.equal(
    (await writeRequest(url, [{ ...batch[0], message: 'excluded' }], headers)).status,
    400
  )
  for (let i = 0; i < 2; i++) {
    const receipt = await writeRequest(url, batch, headers)
    assert.equal(receipt.status, 200)
    assert.deepEqual(await receipt.json(), { stored: true })
  }
  const directory = join(server.dataDir, 'usage-batches', at.slice(0, 10))
  const files = await readdir(directory)
  assert.equal(files.length, 1)
  assert.deepEqual(JSON.parse(await readFile(join(directory, files[0]), 'utf8')), batch[0])
  assert.equal((await fetch(url)).status, 405)
})

test('operations profiles stay behind the operations password and summary stays aggregate-only', async (t) => {
  const server = await startTestServer({ operationsPassword: 'test-operations-secret' })
  t.after(() => server.close())
  const { token } = await server.usageTokens.issue()
  const headers = {
    authorization: `Basic ${Buffer.from('operations:test-operations-secret').toString('base64')}`
  }
  const summary = `${server.base}/api/usage-summary`
  const page = `${server.base}/operations`
  assert.equal((await fetch(page)).status, 401)
  assert.equal((await fetch(summary, { headers: { 'x-upload-token': token } })).status, 401)
  const empty = await (await fetch(summary, { headers })).json()
  assert.equal(empty.activeUsers, null)
  assert.equal((await fetch(`${summary}?start=2026-02-30&end=2026-03-01`, { headers })).status, 400)
  const batch = ['install-one', 'install-two'].map((install) => ({
    id: install,
    install,
    user: 'example-user',
    at: new Date(Date.now() - 86_400_000).toISOString(),
    version: '1',
    event: 'bw_usage_action',
    attributes: { action_id: 'worktree.create' }
  }))
  batch[1].version = '2'
  batch.push({
    ...batch[0],
    id: 'agent-error',
    event: 'agent_error',
    attributes: { agent_kind: 'codex' }
  })
  batch.push({
    ...batch[0],
    id: 'scheduled-automation',
    attributes: { action_id: 'automation.run_scheduled' }
  })
  const upload = await writeRequest(`${server.base}/api/usage-batches`, batch, {
    'x-upload-token': token
  })
  assert.equal(upload.status, 200)
  const response = await fetch(summary, { headers })
  assert.equal(response.headers.get('cache-control'), 'no-store')
  const payload = await response.text()
  assert.doesNotMatch(payload, /example-user|install-one/)
  assert.deepEqual([JSON.parse(payload).activeUsers, JSON.parse(payload).activeInstalls], [1, 2])
  const html = await fetch(page, { headers })
  assert.equal(html.status, 200)
  const overview = await html.text()
  assert.match(overview, /Monica.*<table/s)
  assert.match(overview, /被使用的功能<\/span><strong>1<\/strong>/)
  assert.doesNotMatch(overview, /定时运行自动化/)
  const scheduled = JSON.parse(payload).features.find(({ id }) => id === 'automation.run_scheduled')
  assert.equal(scheduled.events, 1)
  assert.equal(scheduled.users, 0)
  const profilePath = overview
    .match(/href="([^"]+person=[a-f0-9]{64})"/)[1]
    .replaceAll('&amp;', '&')
  assert.equal((await fetch(server.base + profilePath)).status, 401)
  const detail = await fetch(`${server.base + profilePath}&log=errors`, { headers })
  assert.equal(detail.status, 200)
  const profile = await detail.text()
  assert.match(profile, /example-user/)
  assert.match(profile, /Agent 异常 · codex/)
  assert.doesNotMatch(profile, /install-one|install-two/)
  const search = await fetch(page, {
    method: 'POST',
    headers,
    body: new URLSearchParams({ q: 'example-user', version: '2' }),
    redirect: 'manual'
  })
  assert.equal(search.status, 303)
  const searchPath = search.headers.get('location')
  assert.doesNotMatch(searchPath, /example-user/)
  const searchPage = await (await fetch(server.base + searchPath, { headers })).text()
  assert.match(searchPage, /1 \/ 1 位活跃用户/)
  assert.match(searchPage, /value="example-user"/)
  const filtered = await (await fetch(`${page}?version=3`, { headers })).text()
  assert.match(filtered, /0 \/ 1 位活跃用户/)
  assert.match(filtered, /活跃用户<\/span><strong>1<\/strong>/)
})

test('telemetry enrollment and backfill can hit their quota while share enrollment, publishing and annotations succeed', async (t) => {
  const server = await startTestServer({ rateLimitPerMinute: 3 })
  t.after(() => server.close())
  const enrollmentHeaders = { 'x-enroll-key': server.config.enrollKey }
  const enrollUsageUrl = `${server.base}/api/usage-client-tokens`
  const enrollment = await writeRequest(enrollUsageUrl, {}, enrollmentHeaders)
  assert.equal(enrollment.status, 201)
  const { token } = await enrollment.json()
  const batchUrl = `${server.base}/api/usage-batches`
  const batch = [
    {
      id: 'backfill',
      at: new Date().toISOString(),
      install: 'install',
      version: '1',
      event: 'bw_usage_action',
      attributes: { action_id: 'worktree.create' }
    }
  ]
  const uploadHeaders = { 'x-upload-token': token }
  assert.equal((await writeRequest(batchUrl, batch, uploadHeaders)).status, 200)
  assert.equal((await writeRequest(batchUrl, batch, uploadHeaders)).status, 200)
  assert.equal((await writeRequest(batchUrl, batch, uploadHeaders)).status, 429)
  assert.equal((await writeRequest(enrollUsageUrl, {}, enrollmentHeaders)).status, 429)

  const shareEnrollment = await writeRequest(
    `${server.base}/api/client-tokens`,
    {},
    enrollmentHeaders
  )
  assert.equal(shareEnrollment.status, 201)
  const { token: shareToken } = await shareEnrollment.json()
  assert.notEqual(shareToken, token)
  const share = await writeRequest(
    `${server.base}/api/shares`,
    {
      content: '<h1>Review</h1>',
      fileName: 'review.html'
    },
    { 'x-upload-token': shareToken }
  )
  assert.equal(share.status, 201)
  const { id } = await share.json()
  const annotationUrl = `${server.base}/api/shares/${id}/annotations`
  const annotation = await writeRequest(annotationUrl, { text: 'Review note' })
  assert.equal(annotation.status, 201)
  const listed = await fetch(annotationUrl).then((response) => response.json())
  assert.equal(listed.items[0].text, 'Review note')
  assert.equal((await writeRequest(annotationUrl, { text: 'Over quota' })).status, 429)
})

test('operations links keep the deployment path prefix from publicBaseUrl', async (t) => {
  const server = await startTestServer({
    operationsPassword: 'test-operations-secret',
    // The service itself is mounted behind a proxy that strips "/monica"; links must add it back.
    publicBaseUrl: 'http://example.test/monica'
  })
  t.after(() => server.close())
  const headers = {
    authorization: `Basic ${Buffer.from('operations:test-operations-secret').toString('base64')}`
  }
  const { token } = await server.usageTokens.issue()
  await writeRequest(
    `${server.base}/api/usage-batches`,
    [
      {
        id: 'action',
        install: 'install',
        user: 'example-user',
        at: new Date().toISOString(),
        version: '1',
        event: 'bw_usage_action',
        attributes: { action_id: 'worktree.create' }
      }
    ],
    { 'x-upload-token': token }
  )
  const overview = await (await fetch(`${server.base}/operations`, { headers })).text()
  assert.match(overview, /href="\/monica\/operations\?/)
  assert.match(overview, /action="\/monica\/operations"/)
  const search = await fetch(`${server.base}/operations`, {
    method: 'POST',
    headers,
    body: new URLSearchParams({ q: 'example-user' }),
    redirect: 'manual'
  })
  assert.equal(search.status, 303)
  assert.match(search.headers.get('location'), /^\/monica\/operations\?/)
})

test('operations resolves only unambiguous anonymous installs at read time', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'usage-map-'))
  const usageMapFile = join(dir, 'users.json')
  const server = await startTestServer({ operationsPassword: 'test', usageMapFile })
  t.after(async () => {
    await server.close()
    await rm(dir, { recursive: true, force: true })
  })
  const { token } = await server.usageTokens.issue()
  const at = new Date().toISOString()
  const rows = ['a', 'a2', 'shared', 'changed', 'unknown', 'changed'].map((install, i) => ({
    at,
    install,
    id: String(i),
    version: '1',
    event: 'bw_usage_action',
    attributes: { action_id: 'worktree.create' },
    ...(i === 5 ? { user: 'Direct' } : {})
  }))
  assert.equal(
    (await writeRequest(`${server.base}/api/usage-batches`, rows, { 'x-upload-token': token }))
      .status,
    200
  )
  const headers = { authorization: `Basic ${Buffer.from('operations:test').toString('base64')}` }
  const summary = async () => (await fetch(`${server.base}/api/usage-summary`, { headers })).json()
  assert.equal((await summary()).activeUsers, 1)
  await writeFile(
    usageMapFile,
    JSON.stringify({ a: ['Demo'], a2: ['Demo'], shared: ['A', 'B'], changed: ['Stale'] })
  )
  const report = await summary()
  assert.equal(report.activeUsers, 2)
  assert.equal(report.activeInstalls, 5)
  assert.equal(report.installsWithUnidentifiedActivity, 3)
  assert.doesNotMatch(JSON.stringify(report), /Direct|Demo|Stale/)
  const page = await (await fetch(`${server.base}/operations`, { headers })).text()
  assert.match(page, /Demo/)
  assert.match(page, /含推断/)
  assert.doesNotMatch(page, /Stale/)
  await writeFile(
    usageMapFile,
    JSON.stringify({
      $aliases: { Direct: 'Demo', A: 'Demo' },
      a: ['Direct', 'Demo'],
      a2: ['Direct'],
      shared: ['A', 'B'],
      changed: ['Demo']
    })
  )
  const merged = await summary()
  assert.equal(merged.activeUsers, 1)
  assert.equal(merged.installsWithUnidentifiedActivity, 2)
  const mergedPage = await (await fetch(`${server.base}/operations`, { headers })).text()
  assert.match(mergedPage, /Demo/)
  assert.doesNotMatch(mergedPage, /Direct/)
  // A different person outside the query window still disqualifies the installation.
  const later = new Date(Date.now() + 3 * 86400000).toISOString()
  const folder = join(server.dataDir, 'usage-batches', later.slice(0, 10))
  await mkdir(folder, { recursive: true })
  await writeFile(
    join(folder, 'later.ndjson'),
    JSON.stringify({ ...rows[0], id: 'later', at: later, user: 'Other' })
  )
  assert.equal((await summary()).installsWithUnidentifiedActivity, 3)
  await writeFile(usageMapFile, '{')
  assert.equal((await summary()).activeUsers, 1)
})
