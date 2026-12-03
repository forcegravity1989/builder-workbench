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
