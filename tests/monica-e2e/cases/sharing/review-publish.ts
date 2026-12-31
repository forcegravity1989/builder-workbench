import { createRequire } from 'node:module'
import type { ElectronApplication, Page } from '@stablyai/playwright-test'
import { SHARE_SERVER_URL } from '../../../../src/shared/workbench/share-server'
import { expect } from '../../../e2e/app-fixtures/workbench-app'

export async function publishReview(
  app: ElectronApplication,
  page: Page,
  file: string,
  visible: Buffer,
  hidden: Buffer,
  view?: (sent: string) => Promise<void>
) {
  const { startTestServer } = createRequire(__filename)(
    '../../../../services/bw-share/test/helpers.mjs'
  )
  const server = await startTestServer()
  try {
    const base: string = server.base
    expect(new URL(base).hostname).toBe('127.0.0.1')
    const token: string = (await server.clientTokens.issue()).token
    // As in share-paste, replace enrollment and route only the test page to the
    // private service. Withhold the success reply so the clipboard is never used.
    const probe = await app.evaluateHandle(
      (_, { base, token, file, origin }) => {
        const network = globalThis.fetch
        let sent = ''
        let link = ''
        let requests = 0
        globalThis.fetch = async (input, init) => {
          const url = input instanceof Request ? input.url : String(input)
          if (url === `${origin}/api/client-tokens` && init?.method === 'POST') {
            return Response.json({ token, createdAt: new Date().toISOString() })
          }
          if (
            url === `${origin}/api/shares` &&
            init?.method === 'POST' &&
            typeof init.body === 'string'
          ) {
            requests++
            if (
              JSON.parse(init.body).fileName === file &&
              new Headers(init.headers).get('x-upload-token') === token
            ) {
              sent = init.body
              const result = await network(`${base}/api/shares`, {
                method: 'POST',
                redirect: 'error',
                headers: { 'content-type': 'application/json', 'x-upload-token': token },
                body: sent
              })
              if (result.ok) {
                link = (await result.json()).url
              }
            }
          }
          return new Response(null, { status: 503 })
        }
        return {
          state: () => ({ sent, link, requests }),
          restore: () => {
            globalThis.fetch = network
          }
        }
      },
      { base, token, file, origin: SHARE_SERVER_URL }
    )
    try {
      await page.getByRole('button', { name: /^(分享为产物|Share as artifact)$/i }).click()
      await page.getByRole('button', { name: /生成链接|Generate link/i }).click()
      await expect(
        page
          .locator('[data-sonner-toast]')
          .filter({
            hasText: /无法分享产物|分享失败|Could not share artifact/i
          })
          .last()
      ).toBeVisible({ timeout: 30000 })
      const { sent, link, requests } = await probe.evaluate((p) => p.state())
      expect(requests).toBe(1)
      expect(new URL(link).origin).toBe(base)
      expect(sent).not.toContain(hidden.toString('base64'))
      const content: string = JSON.parse(sent).content
      expect(content).toContain('确认页原型')
      expect(content).toContain('<img src="../root.png"')
      expect(content).toContain(`data:image/png;base64,${visible.toString('base64')}`)
      expect(content.match(/data:image\/png;base64,/g)).toHaveLength(1)
      const raw = await fetch(`${link}/raw`, { redirect: 'error' })
      expect(raw.status).toBe(200)
      expect(await raw.text()).toBe(content)
      await view?.(sent)
      return '回环服务收到一次分享。请求和保存的正文一致，含 32 × 24 的插图，根级图片保留原引用且没有图像内容。测试拦截成功回复，桌面提示分享失败。'
    } finally {
      await probe.evaluate((p) => p.restore())
    }
  } finally {
    await server.close()
  }
}
