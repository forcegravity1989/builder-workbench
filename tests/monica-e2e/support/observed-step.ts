import { test, type TestInfo } from '@playwright/test'
import { writeFileSync } from 'node:fs'

// Use when a separate process captured the decisive frame before its assertion could finish.
export async function observedStep(
  info: TestInfo,
  action: string,
  expected: string,
  actual: string,
  ids: string[],
  shot: Buffer
) {
  await test.step(action, async () => {
    await info.attach('预期', {
      body: JSON.stringify({ action, expected }),
      contentType: 'application/json'
    })
    if (!actual.trim() || !shot.length || !ids.length) {
      throw new Error('缺少当前步骤读数或截图')
    }
    const file = info.outputPath(`step-${info.attachments.length}.png`)
    writeFileSync(file, shot)
    await info.attach(`局部-${action}`, { path: file, contentType: 'image/png' })
    await info.attach('实测', { body: actual, contentType: 'text/plain' })
    await info.attach('已核对条件', {
      body: JSON.stringify({ action, ids }),
      contentType: 'application/json'
    })
  })
}
