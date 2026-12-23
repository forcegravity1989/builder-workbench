import assert from 'node:assert/strict'
import http from 'node:http'
import { createHash, randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import test from 'node:test'
import { loadConfig } from '../src/config.mjs'
import {
  claimString,
  createSsoRuntime,
  extractMatchedText,
  safeShareRedirect,
  viewerLoginLocation
} from '../src/sso.mjs'
import { startTestServer, writeRequest } from './helpers.mjs'

test('project publication binds the creator to SSO and only exposes committed revisions', async (t) => {
  const projectDir = await mkdtemp(join(tmpdir(), 'bw-projects-'))
  t.after(() => rm(projectDir, { recursive: true, force: true }))
  const config = loadConfig({ ...ssoEnv(await startIdp(t)), BW_SHARE_PROJECTS_DIR: projectDir })
  const server = await startTestServer({
    projectDir,
    sso: config.sso,
    publicBaseUrl: config.publicBaseUrl
  })
  t.after(() => server.close())
  const route = '/monica/s/abcdefghijklmnopqrstuv'
  const alice = { cookie: await signIn(server.base, 'alice', route), 'x-monica-account': 'a001' }
  const bob = { cookie: await signIn(server.base, 'bob', route), 'x-monica-account': 'b002' }
  const id = randomUUID()
  const base = `${server.base}/api/projects/`
  const url = base + id
  const name = 'MaaS'
  const inventory = createHash('sha256')
    .update(JSON.stringify(['github.com/a/server', 'github.com/a/web']))
    .digest('hex')
  const prepare = (headers) =>
    fetch(url, {
      method: 'PUT',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({ name, inventory })
    })
  assert.equal((await fetch(url)).status, 401)
  assert.equal((await prepare(alice)).status, 200)
  assert.equal((await prepare(bob)).status, 403)
  assert.equal((await fetch(url, { headers: bob })).status, 404)
  const files = {
    '.bw/repositories.json': JSON.stringify({
      schema_version: 1,
      name,
      repositories: ['github.com/a/web', 'github.com/a/server']
    })
  }
  const body = { base: null, operationId: randomUUID(), files }
  assert.equal(
    (await writeRequest(url, body, { ...alice, 'x-monica-account': 'b002' })).status,
    401
  )
  assert.equal((await writeRequest(url, { ...body, creator: 'b002' }, bob)).status, 403)
  assert.equal(
    (await writeRequest(url, { ...body, files: { ...files, '../secret': 'bad' } }, alice)).status,
    400
  )
  const first = await writeRequest(url, body, alice)
  assert.equal(first.status, 200)
  const { revision } = await first.json()
  assert.match(revision, /^[a-f0-9]{40}$/)
  assert.equal((await (await writeRequest(url, body, alice)).json()).revision, revision)
  assert.equal((await writeRequest(url, { ...body, operationId: randomUUID() }, alice)).status, 409)
  const read = await (await fetch(url, { headers: bob })).json()
  assert.equal(read.canWrite, false)
  assert.deepEqual(read.files, files)
  assert.deepEqual((await (await fetch(`${base}mine`, { headers: bob })).json()).projects, [])
  assert.deepEqual((await (await fetch(`${base}mine`, { headers: alice })).json()).projects, [
    { id, name, repositories: ['github.com/a/web', 'github.com/a/server'] }
  ])
  assert.equal((await fetch(`${url}?revision=${'0'.repeat(40)}`, { headers: bob })).status, 404)
  assert.equal(
    (await (await fetch(`${url}?known=${revision}`, { headers: bob })).json()).unchanged,
    true
  )
  const manifestPath = '.bw/repositories.json'
  const version = 'v1.0 团队版'
  const planPath = `.bw/planning/${version}/data.json`
  const acceptancePath = `.bw/planning/${version}/acceptance.json`
  const send = (base, files, operationId = randomUUID()) =>
    writeRequest(url, { base, files, operationId }, alice)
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
  assert.equal((await send(updated, files)).status, 400)
  const nextInventory = createHash('sha256').update(JSON.stringify(nextRepositories)).digest('hex')
  const recover = async (id, headers) =>
    (
      await fetch(base + id, {
        method: 'PUT',
        headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify({ name, inventory: nextInventory })
      })
    ).json()
  assert.equal((await recover(randomUUID(), alice)).id, id)
  const other = (await recover(randomUUID(), bob)).id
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
        url: 'https://github.com/a/server/issues/32',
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
  const changed = await advance(amended, {
    '.bw/project.toml': 'name = "项目"\n',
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
    sourceCommit: accepted,
    revision: `sha256:${createHash('sha256').update(rawAcceptance).digest('hex')}`
  }
  const nextPlan = {
    ...plan,
    version: 'v2.0',
    cycleId: 'next-cycle',
    summary: { ...plan.summary, progressSource }
  }
  await advance(changed, { '.bw/planning/v2.0/data.json': JSON.stringify(nextPlan) })

  // Initial sharing may need an old plan before its acceptance and the latest revision.
  const otherUrl = base + other
  const stage = async (base, files) => {
    const response = await writeRequest(
      otherUrl,
      { stage: { base, files, operationId: randomUUID() } },
      bob
    )
    assert.equal(response.status, 200)
    const result = await response.json()
    assert.equal(result.current, null)
    return result.revision
  }
  const initial = { [manifestPath]: nextManifest, [planPath]: raw }
  const abandoned = await stage(null, initial)
  const historical = await stage(null, initial)
  assert.equal((await writeRequest(otherUrl, { activate: abandoned }, bob)).status, 409)
  assert.equal((await writeRequest(otherUrl, { activate: historical }, alice)).status, 403)
  const pinned = JSON.stringify({
    ...acceptance,
    planRef: { ...planRef, sourceCommit: historical }
  })
  const evidence = await stage(historical, { [acceptancePath]: pinned })
  assert.equal((await fetch(otherUrl, { headers: alice })).status, 404)
  assert.equal((await fetch(`${otherUrl}?revision=${historical}`, { headers: alice })).status, 404)
  assert.equal((await (await fetch(otherUrl, { headers: bob })).json()).revision, null)
  const finalPlan = raw.replace('共同目标', '新目标')
  const activate = await stage(evidence, { [planPath]: finalPlan })
  assert.equal((await writeRequest(otherUrl, { activate: evidence }, bob)).status, 409)
  assert.equal((await writeRequest(otherUrl, { activate }, bob)).status, 200)
  assert.equal((await writeRequest(otherUrl, { activate }, bob)).status, 200)
  assert.equal((await writeRequest(otherUrl, { stage: body }, bob)).status, 409)
  const formal = await (await fetch(otherUrl, { headers: alice })).json()
  assert.equal(formal.revision, activate)
  assert.equal(formal.files[planPath], finalPlan)
  assert.equal(formal.files[acceptancePath], pinned)
  assert.equal((await fetch(`${otherUrl}?revision=${abandoned}`, { headers: alice })).status, 404)
  const prior = await (await fetch(`${otherUrl}?revision=${historical}`, { headers: alice })).json()
  assert.equal(prior.files[planPath], raw)
})

const HTML = '<!doctype html><h1>Report</h1>'

/** @param {Record<string, string>} [extra] */
function ssoEnv(idp, extra = {}) {
  return {
    BW_SHARE_PUBLIC_BASE_URL: 'http://127.0.0.1:9/monica',
    BW_SHARE_SSO_CLIENT_ID: 'bw-share',
    BW_SHARE_SSO_CLIENT_SECRET: 'client-secret-value',
    BW_SHARE_SSO_AUTHORIZE_URL: `${idp}/authorize`,
    BW_SHARE_SSO_TOKEN_URL: `${idp}/token`,
    BW_SHARE_SSO_USERINFO_URL: `${idp}/userinfo`,
    BW_SHARE_SSO_SESSION_SECRET: '0123456789abcdef',
    BW_SHARE_SSO_SCOPE: 'openid',
    BW_SHARE_SSO_SUBJECT_CLAIM: 'uid',
    BW_SHARE_SSO_AUTHORIZE_PARAMS: '{"prompt":"login"}',
    ...extra
  }
}

/** @param {unknown} body @param {number} [status] */
function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' }
  })
}

test('SSO stays off when unset and rejects incomplete identity settings', () => {
  assert.equal(loadConfig({}).sso.enabled, false)
  assert.throws(
    () => loadConfig({ BW_SHARE_SSO_CLIENT_ID: 'bw-share' }),
    /SSO configuration is incomplete/
  )
  assert.throws(
    () => loadConfig(ssoEnv('http://idp.example', { BW_SHARE_SSO_SESSION_SECRET: 'short' })),
    /at least 16 characters/
  )
  assert.throws(
    () => loadConfig(ssoEnv('http://idp.example', { BW_SHARE_SSO_DISPLAY_NAME_MATCH: '(' })),
    /regular expression/
  )
  const enabled = loadConfig(
    ssoEnv('http://idp.example', { BW_SHARE_PUBLIC_BASE_URL: 'https://share.example.com' })
  )
  assert.equal(enabled.sso.enabled, true)
  assert.equal(enabled.sso.secureCookie, true)
  assert.equal(enabled.sso.subjectClaim, 'uid')
  assert.equal(enabled.sso.usernameClaim, 'uid')
  assert.equal(enabled.sso.displayNameClaim, 'name')
})

test('claim helpers read a nested W3 profile and a display-name expression', () => {
  assert.equal(claimString({ user: { uid: 'a001' } }, 'user.uid'), 'a001')
  assert.equal(extractMatchedText('uid=a001,爱丽丝', '^uid=[^,]+,(.+)$'), '爱丽丝')
  assert.equal(extractMatchedText('爱丽丝', '^uid=[^,]+,(.+)$'), '')
  assert.equal(safeShareRedirect('https://evil.example/phish'), '/')
  assert.equal(safeShareRedirect('//evil.example'), '/')
  assert.equal(safeShareRedirect('/s/abcdefghijklmnopqrstuv?x=1'), '/s/abcdefghijklmnopqrstuv?x=1')
  assert.equal(
    safeShareRedirect('/monica/s/abcdefghijklmnopqrstuv', '/monica'),
    '/monica/s/abcdefghijklmnopqrstuv'
  )
  assert.equal(safeShareRedirect('/monica/api/auth/sso/login'), '/')
  assert.equal(safeShareRedirect('/other/s/abcdefghijklmnopqrstuv', '/monica'), '/')
  assert.equal(
    viewerLoginLocation('https://share.example/monica', 'abcdefghijklmnopqrstuv'),
    'https://share.example/monica/api/auth/sso/login?redirect=%2Fmonica%2Fs%2Fabcdefghijklmnopqrstuv'
  )
})

test('userinfo falls back from an error envelope to JSON POST, and login cannot leave the share', async () => {
  /** @type {string[]} */
  const methods = []
  const settings = loadConfig(
    ssoEnv('https://idp.example', {
      BW_SHARE_PUBLIC_BASE_URL: 'https://share.example.com',
      BW_SHARE_SSO_SUBJECT_CLAIM: 'sub',
      BW_SHARE_SSO_USERNAME_CLAIM: 'preferred_username',
      BW_SHARE_SSO_DISPLAY_NAME_CLAIM: 'cn',
      BW_SHARE_SSO_DISPLAY_NAME_MATCH: '^uid=[^,]+,(.+)$'
    })
  ).sso
  const runtime = createSsoRuntime({
    sso: settings,
    fetchImpl: async (_url, init) => {
      methods.push(init?.method ?? 'GET')
      if (init?.method === 'POST' && String(init.body).includes('grant_type')) {
        return jsonResponse({ access_token: 'token-1', token_type: 'bearer' })
      }
      if (init?.method === 'GET') {
        return jsonResponse({ errorCode: 'E1', errorDesc: 'use post' })
      }
      assert.equal(JSON.parse(String(init?.body)).access_token, 'token-1')
      return jsonResponse({ sub: 'a001', preferred_username: 'alice', cn: 'uid=a001,爱丽丝' })
    }
  })

  assert.throws(() => runtime.beginLogin('https://example.com/share'), /requires a share viewer/)
  const redirect = '/s/abcdefghijklmnopqrstuv'
  const login = runtime.beginLogin(redirect)
  const authorize = new URL(login.location)
  const browserCookie = login.cookie.split(';')[0]
  assert.match(login.cookie, /HttpOnly; Path=\/api\/auth\/sso\/callback; SameSite=Lax/)
  assert.match(login.cookie, /Secure/)
  assert.equal(
    authorize.searchParams.get('redirect_uri'),
    'https://share.example.com/api/auth/sso/callback'
  )
  authorize.searchParams.set('code', 'abc')
  const unrelatedBrowser = await runtime.completeLogin(authorize.searchParams, '')
  assert.equal(unrelatedBrowser, null)
  assert.deepEqual(methods, [])
  const done = await runtime.completeLogin(authorize.searchParams, browserCookie)
  assert.equal(done.location, redirect)
  assert.match(done.cookies?.[0] ?? '', /Max-Age=0/)
  const sessionCookie = done.cookies?.[1] ?? ''
  assert.match(sessionCookie, /HttpOnly/)
  assert.match(sessionCookie, /Secure/)
  assert.deepEqual(methods, ['POST', 'GET', 'POST'])

  const again = await runtime.completeLogin(authorize.searchParams, browserCookie)
  assert.equal(again, null)

  const session = runtime.sessionView({
    headers: { cookie: sessionCookie.split(';')[0] }
  })
  assert.deepEqual(session, {
    ssoEnabled: true,
    user: { username: 'alice' }
  })
})

test('a configured share service stamps the W3 account and ignores a client-supplied author', async (t) => {
  const idp = await startIdp(t)
  const loaded = loadConfig(ssoEnv(idp))
  const server = await startTestServer({ publicBaseUrl: loaded.publicBaseUrl, sso: loaded.sso })
  t.after(() => server.close())

  const created = await (
    await writeRequest(`${server.base}/api/shares`, { content: HTML, fileName: 'r.html' })
  ).json()
  const blocked = await fetch(`${server.base}/s/${created.id}`, { redirect: 'manual' })
  assert.equal(blocked.status, 302)
  const login = new URL(blocked.headers.get('location') ?? '')
  assert.equal(login.origin + login.pathname, 'http://127.0.0.1:9/monica/api/auth/sso/login')
  assert.equal(login.searchParams.get('redirect'), `/monica/s/${created.id}`)
  const failed = await fetch(`${server.base}/s/${created.id}?sso_error=login_failed`, {
    redirect: 'manual'
  })
  assert.equal(failed.status, 200)
  const failedPage = await failed.text()
  assert.equal(failedPage.includes('sso-account'), false)
  assert.match(failedPage, /author-label/)
  const lostState = await fetch(`${server.base}/api/auth/sso/callback`, { redirect: 'manual' })
  assert.equal(lostState.status, 400)
  assert.match(await lostState.text(), /请重新打开原分享链接/)
  const redirect = `/monica/s/${created.id}`
  const alice = await signIn(server.base, 'alice', redirect)
  const bob = await signIn(server.base, 'bob', redirect)
  const api = `${server.base}/api/shares/${created.id}/annotations`

  assert.equal((await writeRequest(api, { author: '伪造', text: '未登录' })).status, 401)
  const posted = await fetch(api, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: alice },
    body: JSON.stringify({ author: '伪造', text: '按钮文案不清楚' })
  })
  assert.equal(posted.status, 201)
  const createdNote = await posted.json()
  assert.equal(createdNote.annotation.author, 'a001')
  assert.equal(createdNote.annotation.signed, true)
  assert.equal('deleteToken' in createdNote, false)
  assert.equal(createdNote.annotation.mine, true)
  assert.equal('authorSubject' in createdNote.annotation, false)

  const asBob = await (await fetch(api, { headers: { cookie: bob } })).json()
  assert.equal(asBob.items[0].author, 'a001')
  assert.equal(asBob.items[0].mine, false)
  const anonymousList = await (await fetch(api)).json()
  assert.equal(anonymousList.items[0].author, 'a001')
  assert.equal('mine' in anonymousList.items[0], false)

  const item = `${api}/${createdNote.annotation.id}`
  assert.equal((await fetch(item, { method: 'DELETE' })).status, 401)
  assert.equal(
    (
      await fetch(item, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', cookie: bob },
        body: JSON.stringify({ text: 'bob edit' })
      })
    ).status,
    403
  )
  const edited = await fetch(item, {
    method: 'PATCH',
    headers: {
      'content-type': 'application/json',
      cookie: alice,
      'x-delete-token': 'stale-token'
    },
    body: JSON.stringify({ text: '改清楚些' })
  })
  assert.equal(edited.status, 200)
  assert.equal((await edited.json()).text, '改清楚些')
  assert.equal((await fetch(item, { method: 'DELETE', headers: { cookie: bob } })).status, 403)
  assert.equal((await fetch(item, { method: 'DELETE', headers: { cookie: alice } })).status, 204)
  assert.deepEqual((await (await fetch(api)).json()).items, [])
})

test('SSO routes stay closed when the service has no identity source', async (t) => {
  const server = await startTestServer()
  t.after(() => server.close())
  assert.deepEqual(await (await fetch(`${server.base}/api/auth/session`)).json(), {
    ssoEnabled: false,
    user: null
  })
  const login = await fetch(`${server.base}/api/auth/sso/login`)
  assert.equal(login.status, 404)
  assert.equal((await login.json()).error.code, 'sso_disabled')
})

/**
 * @param {import('node:test').TestContext} t
 */
function startIdp(t) {
  /** @type {Record<string, { uid: string, preferred_username: string, name: string }>} */
  const users = {
    alice: { uid: 'a001', preferred_username: 'alice', name: '爱丽丝' },
    bob: { uid: 'b002', preferred_username: 'bob', name: '鲍勃' }
  }
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://idp.local')
    if (url.pathname === '/token') {
      const chunks = []
      for await (const chunk of req) {
        chunks.push(chunk)
      }
      const code = new URLSearchParams(Buffer.concat(chunks).toString('utf8')).get('code') ?? ''
      const user = users[code]
      if (!user) {
        res.writeHead(400, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ error: 'invalid_grant' }))
        return
      }
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ access_token: `tok-${code}`, token_type: 'bearer', uid: user.uid }))
      return
    }
    if (url.pathname === '/userinfo') {
      const code = String(req.headers.authorization ?? '').replace('Bearer tok-', '')
      const user = users[code]
      if (!user) {
        res.writeHead(401, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ error: 'invalid_token' }))
        return
      }
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify(user))
      return
    }
    res.writeHead(404)
    res.end()
  })
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const address = /** @type {import('node:net').AddressInfo} */ (server.address())
      t.after(() => new Promise((done) => server.close(done)))
      resolve(`http://127.0.0.1:${address.port}`)
    })
  })
}

/**
 * @param {string} base
 * @param {string} code
 * @param {string} redirect
 */
async function signIn(base, code, redirect) {
  const start = await fetch(`${base}/api/auth/sso/login?redirect=${encodeURIComponent(redirect)}`, {
    redirect: 'manual'
  })
  assert.equal(start.status, 302)
  const authorize = new URL(start.headers.get('location') ?? '')
  assert.equal(authorize.searchParams.get('client_id'), 'bw-share')
  assert.equal(authorize.searchParams.get('response_type'), 'code')
  assert.equal(authorize.searchParams.get('scope'), 'openid')
  assert.equal(authorize.searchParams.get('prompt'), 'login')
  assert.equal(
    authorize.searchParams.get('redirect_uri'),
    'http://127.0.0.1:9/monica/api/auth/sso/callback'
  )
  const state = authorize.searchParams.get('state')
  const stateCookie = start.headers.getSetCookie()[0]
  assert.match(stateCookie, /Path=\/monica\/api\/auth\/sso\/callback/)
  const callback = await fetch(`${base}/api/auth/sso/callback?code=${code}&state=${state}`, {
    redirect: 'manual',
    headers: { cookie: stateCookie.split(';')[0] }
  })
  assert.equal(callback.status, 302)
  assert.equal(callback.headers.get('location'), redirect)
  const [clearState, setCookie] = callback.headers.getSetCookie()
  assert.match(clearState, /Max-Age=0/)
  assert.match(setCookie, /Path=\/monica;/)
  assert.match(setCookie, /HttpOnly/)
  assert.doesNotMatch(setCookie, /Secure/)
  return setCookie.split(';')[0]
}
