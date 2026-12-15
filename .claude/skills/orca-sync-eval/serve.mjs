import { execFileSync, spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { readFileSync, realpathSync } from 'node:fs'
import path from 'node:path'

const [directory] = process.argv.slice(2)
if (!directory) {
  throw new Error('Usage: node serve.mjs <fixture-directory>')
}
const root = realpathSync(directory)
const manifest = JSON.parse(readFileSync(path.join(root, 'manifest.json'), 'utf8'))
const port = Number(/^http:\/\/127\.0\.0\.1:(\d+)$/.exec(manifest.clone?.origin)?.[1])
if (manifest.fixture !== 'base-1090-synthetic-01' || !port || port > 65535) {
  throw new Error('Expected a generated synthetic fixture manifest and a loopback port')
}
const gitRoot = path.join(root, 'git')
if (realpathSync(gitRoot) !== gitRoot) {
  throw new Error('Expected a local fixture Git directory')
}
const baseEnv = Object.fromEntries(
  Object.entries(process.env).filter(
    ([name]) => !/^GIT_|TOKEN|SECRET|PASSWORD|API_KEY|CREDENTIAL/i.test(name)
  )
)
baseEnv.GIT_CONFIG_NOSYSTEM = '1'
baseEnv.GIT_CONFIG_GLOBAL = path.join(root, 'empty.gitconfig')
for (const [name, ref] of [
  ['materials.git', manifest.materials.ref],
  ['demo.git', manifest.clone.head]
]) {
  const repo = path.join(gitRoot, name)
  if (realpathSync(repo) !== repo || !/^[a-f0-9]{40}$/.test(ref)) {
    throw new Error(`Expected a local synthetic repository: ${name}`)
  }
  const state = execFileSync(
    'git',
    [`--git-dir=${repo}`, 'rev-parse', '--is-bare-repository', 'HEAD'],
    {
      env: baseEnv,
      encoding: 'utf8',
      windowsHide: true
    }
  )
    .trim()
    .split(/\r?\n/)
  if (state[0] !== 'true' || state[1] !== ref) {
    throw new Error(`Synthetic fixture HEAD mismatch: ${name}`)
  }
}
const quickHtml = readFileSync(path.join(root, 'quick.html'))
const routes = /^\/(materials|demo)\.git\/(info\/refs|git-upload-pack)$/

const server = createServer((request, response) => {
  const [pathname, query] = request.url.split('?', 2)
  if (request.method === 'GET' && pathname === '/check' && query === undefined) {
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(quickHtml)
    return
  }
  const route = routes.exec(pathname)
  const advertise = route?.[2] === 'info/refs'
  if (
    !route ||
    (advertise
      ? request.method !== 'GET' || request.url !== `${pathname}?service=git-upload-pack`
      : request.method !== 'POST' || query !== undefined)
  ) {
    response.writeHead(404).end()
    return
  }
  const env = {
    ...baseEnv,
    GIT_PROJECT_ROOT: gitRoot,
    GIT_HTTP_EXPORT_ALL: '1',
    PATH_INFO: pathname,
    QUERY_STRING: query ?? '',
    REQUEST_METHOD: request.method,
    CONTENT_TYPE: request.headers['content-type'] ?? '',
    CONTENT_LENGTH: request.headers['content-length'] ?? '',
    HTTP_GIT_PROTOCOL: request.headers['git-protocol'] ?? '',
    REMOTE_ADDR: '127.0.0.1'
  }
  const child = spawn('git', ['http-backend'], { env, windowsHide: true })
  request.pipe(child.stdin)
  response.on('close', () => {
    if (!response.writableFinished) {
      child.kill()
    }
  })
  let head = Buffer.alloc(0)
  let started = false
  child.stdout.on('data', (chunk) => {
    if (started) {
      response.write(chunk)
      return
    }
    head = Buffer.concat([head, chunk])
    const separator = head.indexOf('\r\n\r\n')
    if (separator === -1) {
      if (head.length > 16384) {
        child.kill()
      }
      return
    }
    for (const line of head.subarray(0, separator).toString().split('\r\n')) {
      const split = line.indexOf(':')
      if (split === -1) {
        continue
      }
      const name = line.slice(0, split)
      const value = line.slice(split + 1).trim()
      if (name.toLowerCase() === 'status') {
        response.statusCode = Number(value.slice(0, 3))
      } else {
        response.setHeader(name, value)
      }
    }
    started = true
    response.write(head.subarray(separator + 4))
  })
  child.stderr.on('data', (chunk) => process.stderr.write(chunk))
  child.stdin.on('error', () => child.kill())
  child.on('error', (error) => console.error(error.message))
  child.on('close', (code) => {
    if (!started) {
      response.statusCode = code === 0 ? 502 : 503
    }
    response.end()
    console.log(request.method, pathname, response.statusCode)
  })
})
server.listen(port, '127.0.0.1', () =>
  console.log(`Fixtures listening on ${manifest.clone.origin}`)
)
