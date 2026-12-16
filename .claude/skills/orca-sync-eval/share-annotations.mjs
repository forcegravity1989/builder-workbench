import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { access, mkdir, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { checkSource } from './batch-shell.mjs'

const fixture =
  '<!doctype html><html lang="zh"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>M149 合成页面</title><style>body{font:18px system-ui;margin:0;background:#eff6ff;color:#141e31} h1 { margin:0; padding:35px 64px } .first-screen {position:relative;height:calc(100vh - 20px)} #near-bottom{position:absolute;bottom:4px;left:calc(50% - 75px);width:150px;height:46px;font:inherit;background:#fff;border:1px solid #6b7890;border-radius:9px} footer{height:850px;padding:20px 64px}</style><body><section class="first-screen"><h1>M149 合成分享页面</h1><button id="near-bottom" type="button">底部验收目标</button></section><footer>合成的可滚动正文</footer></body></html>'
const annotation = 'M149 本机验收批注'
export async function verifyShareAnnotations({
  target,
  sha,
  browser,
  output,
  stage = 'base',
  catalog
}) {
  assert.match(sha, /^[a-f0-9]{40}$/)
  assert.ok(['base', 'first', 'repair'].includes(stage))
  catalog ??= stage === 'base' ? sha : undefined
  assert.match(catalog, /^[a-f0-9]{40}$/, '请提供 --catalog <冻结矩阵完整 SHA>')
  const root = path.resolve(target)
  const verifySource = checkSource(root, sha)
  verifySource()
  const toolSha = execFileSync('git', ['rev-parse', 'HEAD'], {
    cwd: import.meta.dirname,
    encoding: 'utf8'
  }).trim()
  const chrome = path.resolve(browser)
  const helper = path.join(root, 'services/bw-share/test/helpers.mjs')
  await access(chrome)
  const { startTestServer, writeRequest } = await import(pathToFileURL(helper))
  const { chromium } = createRequire(path.join(root, 'package.json'))('playwright-core')
  await mkdir(output)
  const evidence = {
    id: 'M149',
    toolSha,
    catalog,
    start: Date.now(),
    fixture: createHash('sha256').update(fixture).digest('hex'),
    stage,
    sha,
    status: 'partial',
    environment: 'Windows Chrome, real bw-share viewer and handler on loopback, SSO disabled',
    scope: 'Intranet deployment and SSO are outside the local run.',
    checks: [],
    issues: [],
    screenshots: [],
    consoleErrors: []
  }
  const check = (name, ok, observed) => evidence.checks.push({ name, ok: Boolean(ok), observed })
  let server
  let context
  let page
  let step = 'Start the real share handler and publish a synthetic HTML page'
  async function shot(name) {
    const file = `M149-${evidence.screenshots.length + 1}.png`
    const bytes = await page.screenshot({ path: path.join(output, file), animations: 'disabled' })
    evidence.screenshots.push({
      file,
      name,
      sha256: createHash('sha256').update(bytes).digest('hex')
    })
  }
  try {
    server = await startTestServer({}, { dataDir: path.join(output, 'share-data') })
    const published = await writeRequest(`${server.base}/api/shares`, {
      content: fixture,
      fileName: 'm149-local-fixture.html'
    })
    assert.equal(published.status, 201)
    const { id, url } = await published.json()
    assert.equal(new URL(url).origin, server.base)
    const api = `${server.base}/api/shares/${id}/annotations`
    const empty = await (await fetch(api)).json()
    check(
      'Published share starts with zero annotations',
      published.status === 201 && empty.items.length === 0,
      { httpStatus: published.status, count: empty.items.length }
    )
    step = 'Open the share in an isolated browser and start the first annotation'
    context = await chromium.launchPersistentContext(path.join(output, 'browser-profile'), {
      executablePath: chrome,
      headless: true,
      viewport: { width: 1000, height: 720 },
      serviceWorkers: 'block',
      args: ['--disable-background-networking', '--disable-component-update', '--no-first-run']
    })
    await context.route('**/*', (route) => {
      const requestUrl = new URL(route.request().url())
      return requestUrl.origin === server.base ? route.continue() : route.abort()
    })
    page = context.pages()[0] ?? (await context.newPage())
    page.setDefaultTimeout(10000)
    page.on('pageerror', (error) => evidence.consoleErrors.push(error.name))
    const frame = page.frameLocator('#content-frame')
    const button = frame.locator('#near-bottom')
    const editor = page.getByRole('dialog', { name: '添加批注' })
    await page.goto(url)
    await button.waitFor()
    const mini = page.getByRole('button', { name: '批注', exact: true })
    await mini.click()
    await frame.locator('html.bw-anno-selecting').waitFor({ state: 'attached' })
    const status = await page.locator('#pick-status').innerText()
    check(
      'First annotation button directly opens element picking',
      (await page.locator('.viewer.selecting #select-hint').isVisible()) &&
        (await editor.isHidden()) &&
        status.includes('点选元素'),
      { hint: status }
    )
    await shot('First annotation enters element picking')
    step = 'Pick the target near the viewport bottom and measure the editor'
    await button.click()
    await editor.waitFor()
    const form = await editor.boundingBox()
    const target = await button.boundingBox()
    const viewport = page.viewportSize()
    const verticalGap = Math.max(
      form.y - target.y - target.height,
      target.y - form.y - form.height,
      0
    )
    const horizontalGap = Math.max(
      form.x - target.x - target.width,
      target.x - form.x - form.width,
      0
    )
    const gap = Math.hypot(verticalGap, horizontalGap)
    const targetBottomMargin = viewport.height - target.y - target.height
    const title = await page.locator('#pop-title').innerText()
    const selector = await page.locator('#pop-title').getAttribute('title')
    check(
      'Editor anchors to the picked element and stays above the viewport bottom',
      targetBottomMargin >= 0 &&
        targetBottomMargin <= 35 &&
        gap <= 25 &&
        form.y >= 0 &&
        form.y + form.height <= viewport.height &&
        selector === '#near-bottom' &&
        title === '底部验收目标',
      { form, target, viewport, gap, targetBottomMargin, title, selector }
    )
    await shot('Annotation editor near bottom target')
    step = 'Submit via Ctrl+Enter and independently read persisted annotation'
    const input = page.getByRole('textbox', { name: '批注正文' })
    await input.fill(annotation)
    const responsePromise = page.waitForResponse(
      (response) => response.url() === api && response.request().method() === 'POST'
    )
    await input.press('Control+Enter')
    const response = await responsePromise
    await editor.waitFor({ state: 'hidden' })
    const postStatus = await page.locator('#pick-status').innerText()
    await page.getByRole('button', { name: /退出/ }).click()
    const locate = page.getByRole('button', { name: '定位批注 1' })
    await locate.waitFor()
    const items = (await (await fetch(api)).json()).items
    const [item] = items
    check(
      'Ctrl+Enter submits one annotation while the list and API show the same target',
      response.ok() &&
        items.length === 1 &&
        item.text === annotation &&
        item.target.selector === '#near-bottom' &&
        (await page.getByText(annotation, { exact: true }).isVisible()),
      {
        httpStatus: response.status(),
        postStatus,
        count: items.length,
        text: item?.text,
        target: item?.target
      }
    )
    step = 'Reload, move away from the target and locate the persisted annotation from the list'
    await page.reload()
    await button.waitFor()
    await locate.waitFor()
    await button.evaluate((element) => element.ownerDocument.defaultView.scrollTo(0, 810))
    const highlightBefore = await button.getAttribute('class')
    const bounds = await page.locator('#content-frame').boundingBox()
    const scrolledTarget = await button.boundingBox()
    await locate.click()
    await frame.locator('#near-bottom.bw-anno-highlight').waitFor({ state: 'visible' })
    const locatedTarget = await button.boundingBox()
    const lastY = await button.evaluate((element) => element.ownerDocument.defaultView.scrollY)
    check(
      'List locator scrolls the persisted annotation target into view and highlights it',
      !highlightBefore?.includes('bw-anno-highlight') &&
        scrolledTarget.y + scrolledTarget.height <= bounds.y &&
        locatedTarget.y >= bounds.y &&
        locatedTarget.x >= bounds.x &&
        locatedTarget.x + locatedTarget.width <= bounds.x + bounds.width &&
        locatedTarget.y + locatedTarget.height <=
          Math.min(viewport.height, bounds.y + bounds.height) &&
        (await page.getByText(annotation, { exact: true }).isVisible()),
      { bounds, highlightBefore, scrolledTarget, locatedTarget, lastY }
    )
    await shot('Persisted annotation located from the list')
    evidence.status = evidence.checks.every(({ ok }) => ok) ? 'pass' : 'partial'
  } catch (error) {
    evidence.issues.push({ step, error: error.name })
    if (page) {
      await shot('last observed page').catch(() => {})
    }
  } finally {
    const close = async (resource, action) => {
      if (!resource) {
        return null
      }
      try {
        await action()
        return true
      } catch (error) {
        evidence.issues.push({ step: 'Cleanup', error: error.name })
        return false
      }
    }
    evidence.cleanup = {
      browserProfileClosed: await close(context, () => context.close()),
      serviceClosed: await close(server, () => server.close()),
      trackedWorktreeUnchanged: false
    }
    try {
      verifySource()
      evidence.cleanup.trackedWorktreeUnchanged = true
    } catch {
      evidence.cleanup.trackedWorktreeUnchanged = false
    }
    if (Object.values(evidence.cleanup).includes(false) || evidence.consoleErrors.length) {
      evidence.status = 'partial'
    }
    evidence.end = Date.now()
    await writeFile(path.join(output, 'evidence.json'), `${JSON.stringify(evidence, null, 2)}\n`)
  }
  return evidence
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { catalog: { type: 'string' } }
  })
  const [target, sha, browser, output, stage] = positionals
  assert.ok(
    target && sha && browser && output && positionals.length <= 5,
    '用法 node share-annotations.mjs <源码工作树> <SHA> <Chrome 路径> <新输出目录> [base|first|repair] [--catalog <K>]'
  )
  const evidence = await verifyShareAnnotations({
    target,
    sha,
    browser,
    output,
    stage,
    catalog: values.catalog
  })
  console.log(JSON.stringify(evidence))
  process.exitCode = evidence.status === 'pass' ? 0 : 1
}
