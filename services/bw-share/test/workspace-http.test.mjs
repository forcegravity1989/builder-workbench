import assert from 'node:assert/strict'
import test from 'node:test'
import { startTestServer, writeRequest } from './helpers.mjs'

test('workspace sharing is editable independently and appears only in the viewer', async (t) => {
  const server = await startTestServer()
  t.after(() => server.close())
  const content = '<h1>Artifact</h1>'
  const created = await (
    await writeRequest(`${server.base}/api/shares`, { content, fileName: 'artifact.html' })
  ).json()
  const api = `${server.base}/api/shares/${created.id}/workspace`
  const viewer = `${server.base}/s/${created.id}`
  const workspace = {
    worktreeId: 'workspace-1',
    sessionId: 'session-1',
    grantId: '1ddba604-b578-4c08-82b4-d632ef17fa47',
    pairingUrl: 'orca://pair?code=fixture'
  }
  const update = (body, token) =>
    fetch(api, {
      method: 'PUT',
      headers: { 'content-type': 'application/json', 'x-edit-token': token },
      body: JSON.stringify(body)
    })
  assert.equal((await update(workspace, 'invalid')).status, 403)
  assert.equal(
    (await update({ ...workspace, pairingUrl: 'https://example.com/' }, created.editToken)).status,
    400
  )
  assert.equal((await update(workspace, created.editToken)).status, 200)
  assert.match(await (await fetch(viewer)).text(), /orca:\/\/pair\?code=fixture/)
  assert.equal(await (await fetch(`${viewer}/raw`)).text(), content)
  assert.doesNotMatch(await (await fetch(`${viewer}/content`)).text(), /orca:\/\/pair/)
  assert.equal((await update(null, created.editToken)).status, 200)
  assert.doesNotMatch(await (await fetch(viewer)).text(), /orca:\/\/pair/)
  assert.equal(await (await fetch(`${viewer}/raw`)).text(), content)
})
