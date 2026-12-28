import type { Page, Locator, TestInfo } from '@playwright/test'
import { writeFileSync } from 'node:fs'
import { PNG } from 'pngjs'
import { test as base } from '../../e2e/app-fixtures/workbench-app'

// Only deliberately written, non-sensitive observations may enter a shareable report.
// Keep the original error (which may contain local paths or service details) on this machine.
export class FailedObservation extends Error {}

const active = new WeakMap<TestInfo, Page>()

export function observePage(info: TestInfo, page: Page) {
  active.set(info, page)
}

// Sample the visible part without scrolling, focusing, or dismissing a covering dialog.
function region(target: Locator) {
  return target.evaluate(
    (element) => {
      const box = element.getBoundingClientRect()
      const left = Math.max(box.left, 0)
      const top = Math.max(box.top, 0)
      const right = Math.min(box.right, innerWidth)
      const bottom = Math.min(box.bottom, innerHeight)
      const samples = [0.15, 0.5, 0.85]
      const clear = samples.every((u) =>
        samples.every((v) =>
          element.contains(
            document.elementFromPoint(left + (right - left) * u, top + (bottom - top) * v)
          )
        )
      )
      return { left, top, right, bottom, width: innerWidth, height: innerHeight, clear }
    },
    undefined,
    { timeout: 3000 }
  )
}

export async function evidence(page: Page, info: TestInfo) {
  observePage(info, page)
  const cdp = await page.context().newCDPSession(page)
  async function image(name: string, bytes: Buffer) {
    const file = info.outputPath(`${name}.png`)
    writeFileSync(file, bytes)
    await info.attach(name, { path: file, contentType: 'image/png' })
  }
  async function screen(name: string) {
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' })
    const bytes = Buffer.from(data, 'base64')
    await image(name, bytes)
    return bytes
  }
  async function capture(action: string, target: Locator) {
    // As in Orca's palette fixture, let the dialog finish entering before measuring it.
    // Ignore looping spinners and leave the actual UI and animation settings untouched.
    await target.evaluate(
      async (element) => {
        const dialog = element.closest(
          '[role="dialog"], [role="alertdialog"], [data-onboarding-modal]'
        )
        if (!dialog) {
          return
        }
        await document.fonts.ready
        const entering = dialog
          .getAnimations({ subtree: true })
          .filter(
            (animation) =>
              animation.playState === 'running' &&
              Number(animation.effect?.getComputedTiming().endTime) <= 1000
          )
        await Promise.allSettled(entering.map((animation) => animation.finished))
      },
      undefined,
      { timeout: 3000 }
    )
    // A guest page paints in its own Electron surface and may be absent from the shell frame.
    if (await target.evaluate((el) => el.tagName === 'WEBVIEW')) {
      const data = await target.evaluate(async (el: Electron.WebviewTag) =>
        (await el.capturePage()).toDataURL()
      )
      if (!data.startsWith('data:image/png;base64,')) {
        throw new Error('未取得网页截图')
      }
      await image(
        `网页-${action}`,
        Buffer.from(data.slice('data:image/png;base64,'.length), 'base64')
      )
    }
    const before = await region(target)
    const bytes = await screen(`全屏-${action}`)
    const after = await region(target)
    if (JSON.stringify(before) !== JSON.stringify(after) || !after.clear) {
      await info.attach('截图待复核', { body: action, contentType: 'text/plain' })
    }
    // Crop the same frame so a toast or layout shift cannot change just the detail.
    const full = PNG.sync.read(bytes)
    const x = Math.floor((before.left * full.width) / before.width)
    const y = Math.floor((before.top * full.height) / before.height)
    const width = Math.ceil((before.right * full.width) / before.width) - x
    const height = Math.ceil((before.bottom * full.height) / before.height) - y
    if (!(width > 0 && height > 0)) {
      throw new Error('证据目标不在可见窗口内')
    }
    const detail = new PNG({ width, height })
    PNG.bitblt(full, detail, x, y, width, height, 0, 0)
    await image(`局部-${action}`, PNG.sync.write(detail))
  }
  return {
    async check(
      action: string,
      expected: string,
      target: Locator,
      verify: () => Promise<string>,
      ids: string[] = []
    ) {
      if (
        !action.trim() ||
        !expected.trim() ||
        info.attachments.some(
          (a) => a.name === '预期' && JSON.parse(a.body!.toString()).action.trim() === action.trim()
        )
      ) {
        throw new Error(`缺少操作、预期或重复步骤：${action}`)
      }
      await test.step(action, async () => {
        await info.attach('预期', {
          body: JSON.stringify({ action, expected }),
          contentType: 'application/json'
        })
        try {
          const actual = await verify()
          if (!actual.trim()) {
            throw new Error('缺少实测结果')
          }
          await info.attach('实测', { body: actual, contentType: 'text/plain' })
          await capture(action, target)
          const declared = conditionSteps(info)
            .filter((c) => c.steps.includes(action))
            .map((c) => c.id)
          if (
            ids.length !== declared.length ||
            new Set(ids).size !== ids.length ||
            ids.some((id) => !declared.includes(id))
          ) {
            throw new Error(`操作与验收条件不符 ${action} ${ids.join('、')}`)
          }
          if (ids.length) {
            await info.attach('已核对条件', {
              body: JSON.stringify({ action, ids }),
              contentType: 'application/json'
            })
          }
        } catch (error) {
          if (error instanceof FailedObservation) {
            await info.attach('实测', { body: error.message, contentType: 'text/plain' })
          }
          // Capture before the caller restores its fixtures. Preserve the original failure.
          await screen('失败现场').catch(() => {})
          throw error
        }
      })
    },
    screen,
    close: () => cdp.detach()
  }
}
function conditionSteps(info: TestInfo) {
  return info.annotations
    .filter((a) => a.type.startsWith('验收条件/'))
    .map((a): { id: string; steps: string[] } => ({
      id: a.type.slice('验收条件/'.length),
      steps: JSON.parse(a.description!)
    }))
}
async function verifyCase(info: TestInfo, workbenchPage: Page) {
  // A renamed or skipped step must not leave an apparently passing case in the index.
  if (info.status === 'passed') {
    const observed = info.attachments
      .filter((a) => a.name === '已核对条件')
      .map((a): { action: string; ids: string[] } => JSON.parse(a.body!.toString()))
    for (const { id, steps } of conditionSteps(info)) {
      const actual = observed.filter((a) => a.ids.includes(id)).map((a) => a.action)
      if (JSON.stringify(steps) !== JSON.stringify(actual)) {
        throw new Error(`${id} 验收步骤不符，声明 ${steps.join(' → ')}，实测 ${actual.join(' → ')}`)
      }
    }
  }
  const page = active.get(info) ?? workbenchPage
  if (
    (info.status === 'failed' || info.status === 'timedOut') &&
    !info.attachments.some((a) => a.name === '失败现场') &&
    page &&
    !page.isClosed()
  ) {
    const capture = await evidence(page, info).catch(() => null)
    if (capture) {
      await capture.screen('失败现场').catch(() => {})
      await capture.close().catch(() => {})
    }
  }
}

// One worker can import several specs. An import-time afterEach belongs to only one suite.
export const test = base.extend<{ verifyEvidence: void }>({
  verifyEvidence: [
    async ({ workbenchPage }, provideFixture, info) => {
      await provideFixture()
      await verifyCase(info, workbenchPage)
    },
    { auto: true }
  ]
})
