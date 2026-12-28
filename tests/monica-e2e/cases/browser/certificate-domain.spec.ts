import { randomBytes, X509Certificate } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:https'
import type { AddressInfo } from 'node:net'
import { LOCAL_HTTPS_TEST_PRIVATE_KEY } from '../../../e2e/app-fixtures/local-https-test-certificate'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { ensureTerminalVisible } from '../../../e2e/desktop/renderer-probes/store'
import { openSite } from '../../support/certificate-site'
import { original, replacement } from '../../support/domain-certificates'
import { evidence, test } from '../../support/evidence'
import { pointNotes } from '../../support/point-notes'

test.use({
  workbenchAppExtraArgs: [
    '--host-resolver-rules=MAP manual.test 127.0.0.1, MAP other.test 127.0.0.1',
    '--proxy-bypass-list=manual.test;other.test'
  ]
})

for (const save of [false, true]) {
  const firstAction = '访问测试域名'
  const confirm = save ? '选择信任此证书' : '选择仍然继续'
  const other = '用另一域名访问原证书'
  const rotate = '原站点换证后重新访问'
  const key = save ? 'trust/changed' : 'confirm/rotate'
  const scope = save ? 'trust/host' : 'confirm/domain'
  const revisit = '在新标签打开原网址'
  const anotherPort = '在新标签打开同域名另一端口'
  const session = 'M100/confirm/session'
  const initial = [`M100/${scope}`, `M100/${key}`, ...(save ? [] : [session])]
  test(
    `M100-${save ? '04' : '03'} · ${confirm}后${save ? '换域名或' : ''}换证书仍会拦截`,
    {
      annotation: [
        ...pointNotes('M100', {
          [scope]: save ? [firstAction, confirm, other] : [firstAction, confirm],
          [key]: [firstAction, confirm, rotate],
          ...(save ? {} : { 'confirm/session': [firstAction, confirm, revisit, anotherPort] })
        }),
        { type: '场景', description: `访问普通域名，${confirm}，再核对信任范围。` },
        { type: '环境', description: '本机工作树' },
        {
          type: '前提',
          description: '隔离浏览器将两个测试域名解析到本机，两份自签证书均在有效期内且匹配两域名。'
        },
        { type: '范围', description: '只验当前进程的顶层网页。重启、导入和撤销另验。' }
      ]
    },
    async ({ workbenchPage: page }, info) => {
      await ensureTerminalVisible(page)
      const stored = () => page.evaluate(() => window.api.browser.trustedCertificatesList())
      expect(await stored()).toEqual([])
      const cert = new X509Certificate(original)
      const rotated = new X509Certificate(replacement)
      expect(cert.fingerprint256).not.toBe(rotated.fingerprint256)
      for (const c of [cert, rotated]) {
        expect(c.checkHost('manual.test')).toBe('manual.test')
        expect(c.checkHost('other.test')).toBe('other.test')
        expect(Date.parse(c.validFrom)).toBeLessThan(Date.now())
        expect(Date.parse(c.validTo)).toBeGreaterThan(Date.now())
      }
      const hosts: string[] = []
      const keyPem = LOCAL_HTTPS_TEST_PRIVATE_KEY
      const server = createServer({ key: keyPem, cert: original }, (req, res) => {
        if (req.url !== '/') {
          res.writeHead(404).end()
          return
        }
        hosts.push(req.headers.host ?? '')
        res.writeHead(200, {
          'Content-Type': 'text/html',
          'Cache-Control': 'no-store',
          Connection: 'close'
        })
        res.end(`<h1>Local HTTPS request ${hosts.length}</h1>`)
      })
      const proof = await evidence(page, info)
      try {
        server.listen(0, '127.0.0.1')
        await once(server, 'listening')
        const port = (server.address() as AddressInfo).port
        const host = `manual.test:${port}`
        const url = `https://${host}/`
        const first = await openSite(page, url)
        await proof.check(
          firstAction,
          '先看到原证书和确认按钮，尚未请求正文。',
          first.summary,
          async () => {
            await expect(first.summary).toContainText(cert.fingerprint256)
            await expect(first.button(save)).toBeVisible()
            expect(hosts).toEqual([])
            return `manual.test，正文请求 0，指纹 ${cert.fingerprint256}`
          },
          initial
        )
        await proof.check(
          confirm,
          '原域名收到一次请求，正文显示相同序号。',
          first.guest,
          async () => {
            await first.button(save).click()
            const title = await first.read(1)
            expect(await stored()).toEqual(
              save
                ? [
                    expect.objectContaining({
                      kind: 'site',
                      host,
                      source: 'interstitial',
                      fingerprintSha256: cert.fingerprint256.replaceAll(':', '').toLowerCase()
                    })
                  ]
                : []
            )
            expect(hosts).toEqual([host])
            return `${hosts[0]}，${title}`
          },
          initial
        )
        await first.close()
        if (save) {
          const second = await openSite(page, `https://other.test:${port}/`)
          await proof.check(
            other,
            '再次显示原证书，请求数不增加。',
            second.summary,
            async () => {
              await expect(second.summary).toContainText(cert.fingerprint256)
              await expect(second.button(true)).toBeVisible()
              expect(hosts).toEqual([host])
              return `other.test 仍需确认，正文请求总数 ${hosts.length}`
            },
            ['M100/trust/host']
          )
          await second.close()
        }
        if (!save) {
          const next = await openSite(page, url)
          await proof.check(
            revisit,
            '同会话新标签直接显示第二次请求的正文，未保存长期信任。',
            next.guest,
            async () => {
              const title = await next.read(2)
              expect(hosts).toEqual([host, host])
              expect(await stored()).toEqual([])
              return `原端点显示 ${title}，保存记录 0 条。`
            },
            [session]
          )
          await next.close()
          let unexpected = 0
          const alternate = createServer({ key: keyPem, cert: original }, (req, res) => {
            if (req.url === '/') {
              unexpected++
            }
            res.writeHead(200).end('other port')
          })
          try {
            alternate.listen(0, '127.0.0.1')
            await once(alternate, 'listening')
            const alternatePort = (alternate.address() as AddressInfo).port
            expect(alternatePort).not.toBe(port)
            const blocked = await openSite(page, `https://manual.test:${alternatePort}/`)
            await proof.check(
              anotherPort,
              '同证书另一端口仍需确认，未收到正文请求。',
              blocked.summary,
              async () => {
                await expect(blocked.summary).toContainText(cert.fingerprint256)
                await expect(blocked.button(false)).toBeVisible()
                expect(unexpected).toBe(0)
                expect(hosts).toEqual([host, host])
                return `原端口 ${port} 请求 2 次，另一端口 ${alternatePort} 仍被拦截，正文请求 0 次。`
              },
              [session]
            )
            await blocked.close()
          } finally {
            if (alternate.listening) {
              const closed = once(alternate, 'close')
              alternate.close()
              alternate.closeAllConnections()
              await closed
            }
          }
        }
        server.setSecureContext({ key: keyPem, cert: replacement })
        server.setTicketKeys(randomBytes(48))
        server.closeAllConnections()
        const again = await openSite(page, url)
        await proof.check(
          rotate,
          '显示连接不安全，原站点未收到新正文请求。',
          again.blocked,
          async () => {
            await expect(again.blocked).toBeVisible()
            // A session rejection may omit the second challenge card.
            const indicator = save ? again.summary : again.blocked.locator('..')
            await expect(indicator).toContainText(
              save ? rotated.fingerprint256 : 'ERR_CERT_AUTHORITY_INVALID'
            )
            expect(hosts).toEqual(save ? [host] : [host, host])
            return `${await again.blocked.innerText()}，正文请求总数 ${hosts.length}`
          },
          [`M100/${key}`]
        )
        await again.close()
      } finally {
        try {
          if (server.listening) {
            const closed = once(server, 'close')
            server.close()
            server.closeAllConnections()
            await closed
          }
        } finally {
          await proof.close()
        }
      }
    }
  )
}
