import { chromium, expect, type TestInfo } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { hostname, userInfo } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'
import { SHARE_SERVER_URL } from '../../../../src/shared/workbench/share-server'

export const receive = '另一台电脑打开本次测试分享，核对图片、样式、字体和交互，再撤销'
const endpoint = () => {
  const base = process.env.MONICA_E2E_REVIEW_ORIGIN ?? ''
  const ws = process.env.MONICA_E2E_REVIEW_BROWSER ?? ''
  const peer = /^ws:\/\/127\.0\.0\.1:\d{1,5}\/M106-([A-Z0-9-]{1,15})\/[a-f0-9]{48}$/.exec(ws)
  if (
    !/^MonicaE2E[a-z0-9_-]*$/i.test(userInfo().username) ||
    !peer ||
    peer[1] === hostname().toUpperCase() ||
    !/^https:\/\/(?:monica-e2e|bw-share-test)\.[a-z0-9.-]+(?::\d{1,5})?$/.test(base) ||
    new URL(base).origin !== base ||
    new URL(base).hostname === new URL(SHARE_SERVER_URL).hostname ||
    process.env.MONICA_E2E_CASE !== 'M106-02' ||
    process.env.MONICA_E2E_PRIVATE_DESKTOP !== '1' ||
    process.env.MONICA_E2E_REVIEW_TEST !== 'authorized-two-machines' ||
    process.env.NODE_TLS_REJECT_UNAUTHORIZED === '0'
  ) {
    throw new Error('需指定另一台专机的授权回环转发和独立测试域名')
  }
  return { base, ws }
}

const receipt = z.object({
  id: z.string().regex(/^[A-Za-z0-9_-]{22}$/),
  editToken: z.string().min(1),
  url: z.string()
})

export async function verifyPeer(info: TestInfo, sent: string, image: Buffer) {
  const { base, ws } = endpoint()
  const token = readFileSync(
    join(process.env.LOCALAPPDATA!, 'MonicaE2E-share.token'),
    'utf8'
  ).trim()
  if (!token || /[\r\n]/.test(token)) {
    throw new Error('未准备测试服务的专用发布凭据')
  }
  const browser = await chromium.connect(ws, { timeout: 15000 }).catch(() => {
    throw new Error('无法连接指定的第二台测试机')
  })
  try {
    // Forward the exact app body already validated at the private receiver, never app credentials.
    const response = await fetch(`${base}/api/shares`, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(30000),
      headers: { 'content-type': 'application/json', 'x-upload-token': token },
      body: sent
    })
    expect(response.status).toBe(201)
    const saved = receipt.safeParse(await response.json())
    if (!saved.success) {
      throw new Error('测试服务未提供有效回执，需核查测试服务残留')
    }
    const link = `${base}/s/${saved.data.id}`
    try {
      if (saved.data.url !== link) {
        throw new Error('测试分享地址与本次发布编号不符')
      }
      const context = await browser.newContext({ serviceWorkers: 'block', acceptDownloads: false })
      let refused = false
      await context.routeWebSocket('**/*', async (socket) => {
        refused = true
        await socket.close()
      })
      await context.route('**/*', async (route) => {
        const req = route.request()
        const url = new URL(req.url())
        if (url.origin !== base || req.method() !== 'GET' || req.redirectedFrom()) {
          refused = true
          await route.abort()
        } else {
          await route.continue()
        }
      })
      const page = await context.newPage()
      page.setDefaultTimeout(15000)
      const opened = await page.goto(link)
      expect(opened?.status()).toBe(200)
      const frame = page.frameLocator('#content-frame')
      const picture = frame.getByAltText('插图')
      await expect(picture).toBeVisible()
      const metrics = await picture.evaluate(async (img: HTMLImageElement) => {
        await document.fonts.ready
        const title = document.querySelector('h1')!
        return {
          width: img.naturalWidth,
          height: img.naturalHeight,
          image: img.src,
          color: getComputedStyle(document.body).backgroundColor,
          family: getComputedStyle(title).fontFamily,
          loaded: (await document.fonts.load('24px ReviewFace', 'Aa')).some(
            (face) => face.status === 'loaded'
          )
        }
      })
      expect(metrics.image === `data:image/png;base64,${image.toString('base64')}`).toBe(true)
      expect(metrics).toMatchObject({
        width: 32,
        height: 24,
        color: 'rgb(46, 86, 124)',
        family: 'ReviewFace',
        loaded: true
      })
      expect(
        await frame.getByAltText('根级图').evaluate((img: HTMLImageElement) => img.naturalWidth)
      ).toBe(0)
      await frame.getByRole('button', { name: '确认', exact: true }).click()
      await expect(frame.getByRole('button', { name: '已确认', exact: true })).toBeVisible()
      expect(refused).toBe(false)
      const shot = info.outputPath('peer.png')
      await frame.locator('body').screenshot({ path: shot })
      await info.attach(`对照-${receive} · 乙机浏览器正文`, {
        path: shot,
        contentType: 'image/png'
      })
      await context.close()
    } catch {
      throw new Error('乙机浏览器未通过分享正文、网络或交互核对')
    } finally {
      const removed = await fetch(`${base}/api/shares/${saved.data.id}`, {
        method: 'DELETE',
        redirect: 'error',
        signal: AbortSignal.timeout(15000),
        headers: { 'x-edit-token': saved.data.editToken }
      })
      expect(removed.ok).toBe(true)
      const gone = await fetch(`${link}/raw`, {
        redirect: 'error',
        signal: AbortSignal.timeout(15000)
      })
      expect(gone.status).toBe(404)
    }
  } finally {
    await browser.close()
  }
}
