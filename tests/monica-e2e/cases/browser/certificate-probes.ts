import { X509Certificate } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:https'
import type { Page } from '@playwright/test'
import { LOCAL_HTTPS_TEST_PRIVATE_KEY } from '../../../e2e/app-fixtures/local-https-test-certificate'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { leafA, leafB, rootA, rootB, expired } from './certificate-chains'

export function localPort(server: ReturnType<typeof createServer>) {
  const address = server.address()
  if (!address || typeof address === 'string' || address.address !== '127.0.0.1') {
    throw new Error('本地证书服务未监听回环地址')
  }
  return address.port
}

export const fingerprint = (pem: string) => new X509Certificate(pem).fingerprint256
export const entries = (page: Page) =>
  page.evaluate(() => window.api.browser.trustedCertificatesList())

export async function trustedSettings(page: Page) {
  await page.evaluate(() => {
    const state = window.__store!.getState()
    state.openSettingsTarget({ pane: 'browser', repoId: null })
    state.openSettingsPage()
  })
  const add = page.getByTestId('browser-trusted-certificates-import')
  await expect(add).toBeVisible()
  const rows = page.getByTestId('browser-trusted-certificate-row')
  const status = page.getByTestId('browser-trusted-certificates-status')
  return {
    add,
    rows,
    status,
    async close() {
      await page.evaluate(() => window.__store!.getState().closeSettingsPage())
      await expect(add).toBeHidden()
    }
  }
}

export async function withCertificateSite(
  pem: string,
  run: (site: { url: string; count: () => number }) => Promise<void>
) {
  let requests = 0
  const server = createServer({ key: LOCAL_HTTPS_TEST_PRIVATE_KEY, cert: pem }, (req, res) => {
    if (req.url !== '/') {
      res.writeHead(404).end()
      return
    }
    res.writeHead(200, {
      'Content-Type': 'text/html',
      'Cache-Control': 'no-store',
      Connection: 'close'
    })
    res.end(`<h1>Local HTTPS request ${++requests}</h1>`)
  })
  try {
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const port = localPort(server)
    await run({ url: `https://127.0.0.1:${port}/`, count: () => requests })
  } finally {
    if (server.listening) {
      const closed = once(server, 'close')
      server.close()
      server.closeAllConnections()
      await closed
    }
  }
}

export function verifyChains() {
  for (const [pem, issuer, other] of [
    [leafA, rootA, rootB],
    [leafB, rootB, rootA],
    [expired, rootA, rootB]
  ]) {
    const leaf = new X509Certificate(pem)
    const ca = new X509Certificate(issuer)
    expect(leaf.ca).toBe(false)
    expect(ca.ca).toBe(true)
    expect(leaf.checkIP('127.0.0.1')).toBeTruthy()
    expect(leaf.verify(ca.publicKey)).toBe(true)
    expect(leaf.verify(new X509Certificate(other).publicKey)).toBe(false)
    expect(Date.parse(ca.validFrom)).toBeLessThan(Date.now())
    expect(Date.parse(ca.validTo)).toBeGreaterThan(Date.now())
    expect(Date.parse(leaf.validFrom)).toBeLessThan(Date.now())
    expect(Date.parse(leaf.validTo) < Date.now()).toBe(pem === expired)
  }
}
