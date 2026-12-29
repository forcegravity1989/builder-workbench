import {
  startLocalHttpsServer,
  startLocalHttpProbeServer
} from '../../../e2e/app-fixtures/local-https-test-server'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { openSite } from '../../support/certificate-site'
import { evidence, test } from '../../support/evidence'
import { notes } from '../../support/version-projects'

const steps = [
  '打开引用未受信资源的网页',
  '在新标签直接访问同一 HTTPS 站点并选择仍然继续',
  '重新打开原网页'
]
const ids = ['M100/confirm/frame']
test(
  'M100-07 · 未受信的图片和连接不弹确认，直接访问确认后同页资源可用',
  notes(
    'M100',
    { 'confirm/frame': steps },
    '查看普通网页中的跨端口图片和 WebSocket，再直接访问并确认对应 HTTPS 端点，返回原网页复核。',
    '本机 HTTP 页面引用同一未受信 HTTPS 端点的图片和连接，两个服务只监听回环地址。',
    '只验子资源与同会话的顶层确认。未验嵌套框架、跨进程和企业代理。'
  ),
  async ({ workbenchPage: page }, info) => {
    const proof = await evidence(page, info)
    try {
      const https = await startLocalHttpsServer()
      try {
        const probe = await startLocalHttpProbeServer(https)
        try {
          const counts = () => [https.assetRequestCount(), https.webSocketConnectionCount()]
          async function checkProbe(allowed: boolean) {
            const site = await openSite(page, probe.url)
            const result = allowed ? 'allowed' : 'blocked'
            const n = allowed ? 2 : 0
            await proof.check(
              steps[allowed ? 2 : 0],
              allowed
                ? '原网页的图片和连接都能使用。'
                : '原网页正常显示，图片和连接均受阻，没有继续或信任按钮。',
              site.guest,
              async () => {
                await expect
                  .poll(() =>
                    site.guest.evaluate(async (el: Electron.WebviewTag) => {
                      try {
                        return await el.executeJavaScript(
                          '[document.querySelector("h1")?.textContent,window.__siblingTlsProbe]'
                        )
                      } catch {
                        return null
                      }
                    })
                  )
                  .toEqual(['Sibling TLS probe', { asset: result, webSocket: result }])
                await expect(site.blocked).toBeHidden()
                await expect(site.button(false)).toBeHidden()
                await expect(site.button(true)).toBeHidden()
                expect(counts()).toEqual([n, n])
                return `原页面仍在，图片和连接${allowed ? '均可用' : '均被阻止'}，两项服务端累计次数分别为 ${counts().join('、')}，未出现确认按钮。`
              },
              ids
            )
            await site.close()
          }
          await checkProbe(false)
          const top = await openSite(page, https.secureUrl)
          await proof.check(
            steps[1],
            '顶层页面出现确认入口，继续后加载正文、图片和连接各一次。',
            top.guest,
            async () => {
              await expect(top.button(false)).toBeVisible()
              await expect(top.button(true)).toBeVisible()
              await top.button(false).click()
              const title = await top.read(1)
              await expect
                .poll(() =>
                  top.guest.evaluate((el: Electron.WebviewTag) =>
                    el.executeJavaScript('window.__localTlsState')
                  )
                )
                .toEqual({ asset: true, webSocket: true })
              await expect.poll(counts).toEqual([1, 1])
              expect(https.documentRequestCount()).toBe(1)
              return `${title}，页面确认图片和连接均可用，服务端正文、图片和连接各一次。`
            },
            ids
          )
          await top.close()
          await checkProbe(true)
        } finally {
          await probe.close()
        }
      } finally {
        await https.close()
      }
    } finally {
      await proof.close()
    }
  }
)
