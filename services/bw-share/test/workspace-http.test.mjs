import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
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

test('the service serves the workspace web client from its own directory', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'bw-share-web-'))
  await fs.mkdir(path.join(root, 'assets'))
  await fs.writeFile(path.join(root, 'web-index.html'), '<!doctype html><title>session</title>')
  await fs.writeFile(path.join(root, 'assets', 'app.js'), 'console.log(1)\n')
  const server = await startTestServer({ workspaceWebRoot: root })
  t.after(async () => {
    await server.close()
    await fs.rm(root, { recursive: true, force: true })
  })

  const page = await fetch(`${server.base}/workspace-web/web-index.html`)
  assert.equal(page.status, 200)
  assert.match(page.headers.get('content-type') ?? '', /^text\/html/)
  assert.match(await page.text(), /session/)
  const script = await fetch(`${server.base}/workspace-web/assets/app.js`)
  assert.equal(script.status, 200)
  assert.equal(await script.text(), 'console.log(1)\n')
  assert.equal((await fetch(`${server.base}/workspace-web/%2e%2e/package.json`)).status, 404)
  assert.equal((await fetch(`${server.base}/workspace-web/missing.js`)).status, 404)
})
