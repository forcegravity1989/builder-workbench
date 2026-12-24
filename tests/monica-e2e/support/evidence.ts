import type { Page, Locator, TestInfo } from '@playwright/test'
import { writeFileSync } from 'node:fs'
import { test } from '../../e2e/app-fixtures/workbench-app'

export async function evidence(page: Page, info: TestInfo) {
  const cdp = await page.context().newCDPSession(page)
  async function image(name: string, bytes: Buffer) {
    const file = info.outputPath(`${name}.png`)
    writeFileSync(file, bytes)
    await info.attach(name, { path: file, contentType: 'image/png' })
  }
  async function screen(name: string) {
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' })
    await image(name, Buffer.from(data, 'base64'))
  }
  return {
    async check(action: string, expected: string, target: Locator, verify: () => Promise<string>) {
      await test.step(action, async () => {
        await info.attach('预期', {
          body: JSON.stringify({ action, expected }),
          contentType: 'application/json'
        })
        const actual = await verify()
        await info.attach('实测', { body: actual, contentType: 'text/plain' })
        await image(`局部-${action}`, await target.screenshot({ animations: 'disabled' }))
        await screen(`全屏-${action}`)
      })
    },
    screen,
    close: () => cdp.detach()
  }
}
test.afterEach(async ({ workbenchPage }, info) => {
  if (info.status === 'failed' || info.status === 'timedOut') {
    const capture = await evidence(workbenchPage, info)
    try {
      await capture.screen('失败现场')
    } finally {
      await capture.close()
    }
  }
})
export { test }
