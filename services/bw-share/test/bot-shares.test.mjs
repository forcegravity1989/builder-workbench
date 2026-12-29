import assert from 'node:assert/strict'
import test from 'node:test'
import { createHash } from 'node:crypto'
import { startTestServer, writeRequest } from './helpers.mjs'

test('Bot links bind updates and withdrawal to the publishing device and pin downloads', async (t) => {
  const server = await startTestServer()
  t.after(() => server.close())
  const url = `${server.base}/api/bot-shares`
  const device = async () => ({ 'x-upload-token': (await server.clientTokens.issue()).token })
  const headers = await device(),
    other = await device()
  const bytes = Buffer.from('bot')
  const archiveSha256 = createHash('sha256').update(bytes).digest('hex')
  const body = {
    name: 'bot-test',
    displayName: 'Test',
    packageId: 'pkg',
    versionId: 'v1',
    archiveSha256,
    packageDigest: archiveSha256,
    content: bytes.toString('base64')
  }
  assert.equal((await writeRequest(url, body)).status, 401)
  const response = await writeRequest(url, body, headers)
  assert.equal(response.status, 200)
  const { share } = await response.json()
  const link = `${url}/${share.id}`
  assert.deepEqual(await (await fetch(url, { headers: other })).json(), [])
  assert.equal((await fetch(link, { method: 'DELETE', headers: other })).status, 404)
  assert.deepEqual(
    Buffer.from(await (await fetch(`${link}/archive?versionId=v1`)).arrayBuffer()),
    bytes
  )
  const update = { ...body, versionId: 'v2', link: { shareId: share.id, expectedVersionId: 'v1' } }
  assert.equal((await writeRequest(url, update, other)).status, 404)
  assert.equal((await writeRequest(url, update, headers)).status, 200)
  assert.equal((await writeRequest(url, update, headers)).status, 409)
  assert.equal((await fetch(`${link}/archive?versionId=v1`)).status, 409)
  assert.equal((await fetch(link, { method: 'DELETE', headers })).status, 200)
  assert.equal((await fetch(link)).status, 404)
})
