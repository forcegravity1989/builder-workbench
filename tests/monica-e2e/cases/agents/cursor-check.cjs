// This is the terminal command wrapper, not a substitute for Cursor. Never forward CLI output or
// credentials to a transcript. Only the fixed synthetic prompt and the parsed response are used.
const { spawnSync } = require('node:child_process')
const { createHash } = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')

function run() {
  const env = process.env
  const nonce = process.argv[2]
  if (
    process.platform !== 'win32' ||
    env.MONICA_E2E_CASE !== 'M117-04' ||
    env.MONICA_E2E_PRIVATE_DESKTOP !== '1' ||
    env.MONICA_E2E_CURSOR_TEST !== 'authorized-resigned-network' ||
    !/^MonicaE2E[\w-]*$/i.test(os.userInfo().username) ||
    !/^[a-f0-9]{32}$/.test(nonce) ||
    env.NODE_USE_SYSTEM_CA !== '1'
  ) {
    return false
  }
  const cwd = fs.realpathSync.native(process.cwd())
  const root = path.dirname(cwd)
  if (
    path.basename(cwd) !== 'project-A' ||
    !path.basename(root).startsWith('monica-links-') ||
    fs.readdirSync(cwd).some((name) => !['.git', '.cursor', '.bw'].includes(name))
  ) {
    return false
  }
  const ticket = path.join(root, `${nonce}.request`)
  const scope = JSON.parse(fs.readFileSync(ticket, 'utf8'))
  if (
    env.MONICA_E2E_DISPOSABLE_USER !== `${env.COMPUTERNAME}\\${os.userInfo().username}` ||
    cwd !== scope.cwd ||
    fs.realpathSync.native(env.USERPROFILE) !== scope.home ||
    fs.realpathSync.native(env.HOME) !== scope.home ||
    !path.basename(path.dirname(scope.home)).startsWith('workbench-e2e-userdata-')
  ) {
    return false
  }
  const exe = fs.realpathSync.native(scope.exe)
  if (
    !/^[a-z]:\\/i.test(exe) ||
    path.basename(exe).toLowerCase() !== 'cursor-agent.exe' ||
    createHash('sha256').update(fs.readFileSync(exe)).digest('hex') !== scope.hash
  ) {
    return false
  }
  if (
    Object.keys(env).some(
      (name) =>
        /^(NODE_EXTRA_CA_CERTS|NODE_TLS_REJECT_UNAUTHORIZED|SSL_CERT_FILE|SSL_CERT_DIR|NODE_OPTIONS|CURSOR_CONFIG_DIR|CURSOR_.*(URL|HOST|ENDPOINT)|HTTPS?_PROXY|ALL_PROXY)$/i.test(
          name
        ) && env[name]
    )
  ) {
    return false
  }
  const call = (args, timeout) =>
    spawnSync(exe, args, {
      cwd,
      windowsHide: true,
      shell: false,
      encoding: 'utf8',
      timeout,
      maxBuffer: 256 * 1024
    })
  const help = call(['--help'], 12000)
  if (
    help.status !== 0 ||
    !['--print', '--mode', 'ask', '--output-format', 'json'].every((s) => help.stdout.includes(s))
  ) {
    return false
  }
  // The ticket is single-use, including on a failed network request.
  fs.writeFileSync(path.join(root, `${nonce}.started`), 'started', { flag: 'wx' })
  const question = `Do not use tools, inspect files or run commands. Reply only with the concatenation of ${nonce.slice(
    0,
    16
  )} and ${nonce.slice(16)}, without spaces.`
  const reply = call(['--print', '--mode', 'ask', '--output-format', 'json', question], 90000)
  if (
    reply.status !== 0 ||
    /certificate|self[ -]signed|unable.to.verify|cert_(?:has|authority|chain)|tls error/i.test(
      reply.stdout + reply.stderr
    )
  ) {
    return false
  }
  const result = JSON.parse(reply.stdout)
  if (
    result.type !== 'result' ||
    result.is_error !== false ||
    result.result.trim() !== nonce ||
    !result.session_id
  ) {
    return false
  }
  fs.writeFileSync(
    path.join(root, `${nonce}.result`),
    JSON.stringify({
      ca: env.NODE_USE_SYSTEM_CA,
      response: result.result.trim(),
      sha256: scope.hash
    }),
    { flag: 'wx' }
  )
  console.log(`CA reply ${result.result.trim()}`)
  return true
}
try {
  if (!run()) {
    process.exitCode = 1
  }
} catch {
  process.exitCode = 1
}
