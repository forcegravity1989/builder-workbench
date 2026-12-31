// Run only on the second disposable Windows machine. Forward this loopback port
// over the dedicated private tunnel. The temporary browser URL is not report data.
import { chromium } from '@playwright/test'
import { hostname, userInfo } from 'node:os'
import { randomBytes } from 'node:crypto'

const name = hostname().toUpperCase()
if (
  process.platform !== 'win32' ||
  !/^[A-Z0-9-]{1,15}$/.test(name) ||
  !/^MonicaE2E[a-z0-9_-]*$/i.test(userInfo().username) ||
  process.env.MONICA_E2E_REVIEW_TEST !== 'authorized-two-machines'
) {
  throw new Error('仅限获准的第二台一次性 Windows 专机')
}

const server = await chromium.launchServer({
  host: '127.0.0.1',
  port: 0,
  headless: true,
  wsPath: `/M106-${name}/${randomBytes(24).toString('hex')}`
})
const stop = setTimeout(() => void server.close(), 420000)
server.once('close', () => clearTimeout(stop))
process.once('SIGINT', () => void server.close())
process.stdout.write(`${server.wsEndpoint()}\n`)
