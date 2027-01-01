import type { ElectronApplication, Locator } from '@stablyai/playwright-test'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import type { evidence } from '../../support/evidence'

export async function checkCopyPreview(
  app: ElectronApplication,
  proof: Awaited<ReturnType<typeof evidence>>,
  trigger: Locator,
  name: string,
  action: string,
  point: string
) {
  const page = trigger.page()
  const dialog = page.getByRole('dialog', { name, exact: true })
  // HostedBotShares uses Node fetch in the desktop runtime, outside renderer routing.
  const probe = await app.evaluateHandle((_electron, server) => {
    const original = globalThis.fetch
    let reads = 0
    let unexpected = 0
    const token = 'isolated-preview-only'
    globalThis.fetch = async (input, init) => {
      const url = input instanceof Request ? input.url : String(input)
      if (url === `${server}/api/client-tokens` && init?.method === 'POST') {
        return Response.json({ token, createdAt: new Date().toISOString() })
      }
      if (
        url === `${server}/api/bot-shares` &&
        init?.method === 'GET' &&
        new Headers(init.headers).get('x-upload-token') === token
      ) {
        reads++
        return Response.json([])
      }
      if (/\/bot-shares(?:[/?#]|$)/.test(url)) {
        unexpected++
      }
      return new Response(null, { status: 503 })
    }
    return {
      count: () => reads,
      unexpected: () => unexpected,
      restore: () => {
        globalThis.fetch = original
      }
    }
  }, 'https://ai.maas.gts.huawei.com/monica')
  try {
    await proof.check(
      action,
      '打开文档助手的副本预览，向自建服务查询链接，无需登录 Orca。停在发布前。',
      dialog,
      async () => {
        await trigger.click()
        await expect(dialog).toBeVisible()
        const publish = dialog.getByRole('button', { name: /^(发布链接|Publish link)$/i })
        await expect(publish).toBeVisible()
        await expect(publish).toBeEnabled({ timeout: 15000 })
        await expect.poll(() => probe.evaluate((value) => value.count())).toBeGreaterThan(0)
        await expect(dialog.getByRole('button', { name: /登录|Sign in/i })).toHaveCount(0)
        await expect(
          dialog.getByText(/无法检查分享链接|Couldn.t check the share link/i)
        ).toHaveCount(0)
        expect(await probe.evaluate((value) => value.unexpected())).toBe(0)
        const count = await probe.evaluate((value) => value.count())
        return `「${name}」显示「${await publish.innerText()}」，拦截自建服务列表请求 ${count} 次，未发布。`
      },
      [point]
    )
    await dialog.getByRole('button', { name: /^(取消|Cancel)$/i }).click()
    await expect(dialog).toBeHidden()
    expect(await probe.evaluate((value) => value.unexpected())).toBe(0)
  } finally {
    await probe.evaluate((value) => value.restore())
    await probe.dispose()
  }
}
