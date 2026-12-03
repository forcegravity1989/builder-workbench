import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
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
  const { token } = await server.clientTokens.issue()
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

test('operations views require a separate password and expose only deduplicated aggregates', async (t) => {
  const server = await startTestServer({ operationsPassword: 'test-operations-secret' })
  t.after(() => server.close())
  const { token } = await server.clientTokens.issue()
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
  assert.match(await html.text(), /Monica.*<table/s)
})
