import { randomUUID } from 'node:crypto'
import type { ElectronApplication, TestInfo } from '@stablyai/playwright-test'
import { receive, verifyPeer } from './review-peer'
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { join, normalize } from 'node:path'
import { PNG } from 'pngjs'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { evidence } from '../../support/evidence'
import { fullDesktopPair } from '../../support/full-desktop-pair'
import { selectMain } from '../../support/paired-worktree'
import { pointNotes } from '../../support/point-notes'
import { withLocalDesktop } from '../../support/local-desktop'
import { projectTest } from '../../support/project-links'
import type { Pair } from '../../support/read-only-pair'
import { handleStatusNotice } from '../../support/status-notice'
import { publishReview } from './review-publish'

const test = projectTest.extend<{ pair: Pair }>({
  seededRepoPath: async ({ projects }, provide) => provide(projects.B),
  pair: async ({ workbenchPage: page, electronApp }, provide, info) => {
    test.skip(
      process.platform !== 'win32' || process.env.MONICA_E2E_PAIRED !== '1',
      '仅 Windows 回环配对'
    )
    await handleStatusNotice(page)
    const identity = await electronApp.evaluate(({ app }) => ({
      pid: process.pid,
      userDataDir: app.getPath('userData')
    }))
    await withLocalDesktop(info, async (host) => {
      info.setTimeout(240000)
      await provide({
        host,
        guest: {
          ...identity,
          page,
          restart: async () => {
            throw new Error('访客不重启')
          }
        }
      })
    })
  }
})

const publish = '甲从已拒绝根目录的预览生成链接，对照发布请求和回环服务保存的网页'

const first = '甲从原型评审通知打开乙的页面，核对跨目录背景和根目录访问请求'
const deny = '甲关闭根目录请求，操作页面并检查两张未显示的图片'
const reopen = '关闭预览，再从同一条通知打开并核对新授权'
const retry = '乙补回插图目录，甲在重开的预览中点击重新加载'
const title = 'review-card.html'
const sender = '原型编写人'
const palette = 'rgb(46, 86, 124)'

function png(width: number, height: number) {
  const image = new PNG({ width, height })
  image.data.fill(255)
  return PNG.sync.write(image)
}

test.use({ trace: 'off', workbenchAppExtraEnv: { MONICA_E2E_DESKTOP_NETWORK: '1' } })
test(
  'M083-02 · 从评审通知重开远程原型，拒绝根目录仍有样式，补回插图后可重试',
  {
    annotation: [
      ...pointNotes(
        'M083',
        {
          'resources/sibling': first,
          'resources/root': first,
          'resources/deny': deny,
          'resources/missing': deny,
          'resources/reopen': reopen,
          'resources/retry': retry
        },
        { M106: { 'remote/denied': publish } }
      ),
      { type: '环境', description: '本机双进程' },
      {
        type: '前提',
        description: 'Windows 回环配对，乙项目有页面、样式和根级图片，插图目录尚未创建。'
      },
      {
        type: '场景',
        description: '甲两次从同一通知打开原型，拒绝开放工作树根目录，再加载乙补回的插图。'
      },
      {
        type: '范围',
        description:
          '从访客本机收件接口准备通知，验证桌面卡片、远端文档预览和资源请求。只发给回环服务，拦截成功回复以免复制链接。未发通知、未验正式服务或换电脑查看。'
      }
    ]
  },
  async ({ pair, projects, electronApp }, info) =>
    review(pair, projects.A, electronApp, info, false)
)

test(
  'M106-02 · 第二台电脑打开远程预览的分享链接，图片字体样式和按钮都可用',
  {
    annotation: [
      ...pointNotes('M106', { 'remote/read': receive }),
      { type: '环境', description: '企业网络专机' },
      {
        type: '前提',
        description:
          '甲双进程只配对本机测试项目，另需无工作树访问权的乙机、专用浏览器转发与获准的 HTTPS 测试服务。'
      },
      {
        type: '场景',
        description: '甲拒绝根目录后分享远程预览，乙新浏览器打开本次地址，甲随后撤销。'
      },
      {
        type: '范围',
        description:
          '原应用上传到回环服务后将同一请求正文转交测试服务，乙验证实际呈现。未验生产登记、剪贴板或物理异机项目来源。'
      }
    ]
  },
  async ({ pair, projects, electronApp }, info) => {
    test.skip(
      process.env.MONICA_E2E_CASE !== 'M106-02' ||
        process.env.MONICA_E2E_REVIEW_TEST !== 'authorized-two-machines',
      '仅在授权双机专门运行'
    )
    info.setTimeout(360000)
    await review(pair, projects.A, electronApp, info, true)
  }
)

async function review(
  pair: Pair,
  root: string,
  electronApp: ElectronApplication,
  info: TestInfo,
  peer: boolean
) {
  const { host, guest } = pair
  const page = guest.page
  const file = join(root, 'docs', title)
  mkdirSync(join(root, 'docs'))
  mkdirSync(join(root, 'styles'))
  if (peer) {
    mkdirSync(join(root, 'figures'))
    copyFileSync(
      join('src', 'renderer', 'src', 'assets', 'fonts', 'Geist-Variable.woff2'),
      join(root, 'styles', 'test.woff2')
    )
    writeFileSync(
      join(root, 'docs', 'click.js'),
      "document.querySelector('button').onclick = function () { this.textContent='已确认' }"
    )
  }
  writeFileSync(
    join(root, 'styles', 'theme.css'),
    `body {background-color:${palette};color:white}${
      peer
        ? '@font-face{font-family:ReviewFace;src:url(test.woff2)} h1{font-family:ReviewFace}'
        : ''
    }`
  )
  const hidden = png(41, 17)
  const visible = png(32, 24)
  if (peer) {
    writeFileSync(join(root, 'figures', 'card.png'), visible)
  }
  writeFileSync(join(root, 'root.png'), hidden)
  writeFileSync(
    file,
    `<!doctype html><meta charset="utf-8"><title>${title}</title>
      <link rel="stylesheet" href="../styles/theme.css">
      <h1>确认页原型${peer ? ' Review' : ''}</h1><button style="position:absolute;top:120px;left:20px;width:160px;height:50px"
      ${peer ? '' : `onclick="this.textContent='已确认'"`}>确认</button>${peer ? '<script src="./click.js"></script>' : ''}
      <img src="../root.png" alt="根级图"><img src="../figures/card.png" alt="插图">`
  )
  const repo = await host.page.evaluate(async (path) => {
    const result = await window.api.repos.add({ path })
    if ('error' in result) {
      throw new Error('未能登记主机项目')
    }
    return result.repo.displayName
  }, root)
  const tree = await selectMain(host.page, repo, null)
  const pairName = '乙的原型主机'
  const pairing = await fullDesktopPair(pair, pairName)
  try {
    const environment = await pairing.connect(false)
    expect(await selectMain(page, repo, environment)).toBe(tree)
    const now = new Date().toISOString()
    const request = await page.evaluate(
      async ({ environment, pageRef, cycleId, now, sender }) => {
        const row = (await window.api.runtimeEnvironments.getStatusSnapshots()).find(
          (s) => s.environmentId === environment
        )
        if (
          !row?.status?.runtimeId ||
          row.transport !== 'ready' ||
          row.verification !== 'verified'
        ) {
          throw new Error('未确认原型主机身份')
        }
        return window.api.runtime.call({
          method: 'workbench.prototypeReview.receive',
          params: {
            event: 'prototype-review',
            purpose: 'invite',
            sender,
            cycleId,
            cycleStartedAt: now,
            round: 1,
            sentAt: now,
            page: { ...pageRef, sourceRuntimeId: row.status.runtimeId }
          }
        })
      },
      {
        environment,
        cycleId: randomUUID(),
        now,
        sender,
        pageRef: {
          sourceEnvironmentId: 'local',
          sourceHostName: pairName,
          worktreeId: tree,
          documentKey: file,
          title
        }
      }
    )
    expect(request).toMatchObject({ ok: true, result: { accepted: true } })
    const web = page.locator('webview[partition="orca-doc-preview"]:visible')
    const pane = page.locator('[data-browser-page-viewport-id]').filter({ has: web })
    const banner = pane.getByRole('status').filter({
      has: page.getByRole('button', { name: /^(允许访问文件夹|Allow folder)$/i })
    })
    const dismiss = banner.getByRole('button', { name: /^(关闭|Dismiss)$/i })
    const check = async (restored: boolean) => {
      await expect(web).toBeVisible({ timeout: 30000 })
      await expect
        .poll(() =>
          page.evaluate(() => {
            const state = window.__store!.getState()
            return [state.activeWorktreeId, state.activeWorkspaceExecutionHostId]
          })
        )
        .toEqual([tree, `runtime:${encodeURIComponent(environment)}`])
      await expect
        .poll(
          () =>
            web.evaluate(async (guest: Electron.WebviewTag) => {
              try {
                return await guest.executeJavaScript(`({
                scheme: location.protocol,
                loaded: document.readyState,
                heading: document.querySelector('h1')?.textContent,
                color: getComputedStyle(document.body).backgroundColor,
                images: [...document.images].map(i => [i.complete, i.naturalWidth, i.naturalHeight]),
                requests: performance.getEntriesByType('resource').map(e => new URL(e.name).pathname.split('/').pop()).sort()
              })`)
              } catch {
                return null
              }
            }),
          { timeout: 30000 }
        )
        .toEqual({
          scheme: 'orca-preview:',
          loaded: 'complete',
          heading: peer ? '确认页原型 Review' : '确认页原型',
          color: palette,
          images: [[true, 0, 0], restored ? [true, 32, 24] : [true, 0, 0]],
          requests: expect.arrayContaining(['card.png', 'root.png', 'theme.css'])
        })
    }
    const fromInbox = async () => {
      await page.getByRole('button', { name: /^评审通知，共/ }).click()
      await page.getByRole('button', { name: '原型评审', exact: true }).click()
      await page.getByRole('button', { name: `${sender} · ${title}`, exact: true }).click()
      await expect(banner).toBeVisible({ timeout: 30000 })
      const directory = await banner.locator('span[title]').getAttribute('title')
      expect(normalize(directory ?? '')).toBe(normalize(root))
      await check(peer)
      return web.evaluate((guest: Electron.WebviewTag) => new URL(guest.getURL()).hostname)
    }
    const proof = await evidence(page, info)
    let grant = ''
    try {
      if (peer) {
        await proof.check(
          receive,
          '乙的独立浏览器展示同一插图、指定背景和加载完成的字体，点击确认后文字变化。撤销后原文不可读。',
          web,
          async () => {
            await fromInbox()
            await dismiss.click()
            await expect(banner).toBeHidden()
            await publishReview(electronApp, page, title, visible, hidden, (sent) =>
              verifyPeer(info, sent, visible)
            )
            return '乙打开本次网页，插图字节一致且为 32 × 24，根级图不可见。背景色和字体匹配，交互成功，撤销后读取返回 404。'
          },
          ['M106/remote/read']
        )
        return
      }
      await proof.check(
        first,
        '页面加载其他目录样式，弹出的是工作树根目录请求，根级图未加载。',
        web,
        async () => {
          grant = await fromInbox()
          expect(grant.length).toBeGreaterThan(0)
          return '样式请求后背景为蓝色，根级图尺寸为零，授权栏指向乙的工作树根目录。'
        },
        ['M083/resources/sibling', 'M083/resources/root']
      )
      await proof.check(
        deny,
        '授权栏消失，背景和标题仍在，两张图均未加载，按钮能确认。',
        web,
        async () => {
          await dismiss.click()
          await expect(banner).toBeHidden()
          await check(false)
          const zoom = await web.evaluate((guest: Electron.WebviewTag) => guest.getZoomFactor())
          await web.click({ position: { x: 70 * zoom, y: 140 * zoom } })
          await expect
            .poll(() =>
              web.evaluate((guest: Electron.WebviewTag) =>
                guest.executeJavaScript('document.querySelector("button").textContent')
              )
            )
            .toBe('已确认')
          return '关闭请求后标题和背景正常，两张图无尺寸，点击确认后文字变为已确认。'
        },
        ['M083/resources/deny', 'M083/resources/missing']
      )
      await proof.check(
        reopen,
        '关闭旧标签后从原通知重开，重新申请根目录，背景正常，根级图仍未显示。',
        web,
        async () => {
          const tab = page
            .locator('div[data-tab-id][data-active="true"]:visible')
            .filter({ hasText: title })
          await tab.click({ button: 'middle' })
          await expect(web).toHaveCount(0)
          const next = await fromInbox()
          expect(next.length).toBeGreaterThan(0)
          expect(next === grant).toBe(false)
          await dismiss.click()
          await expect(banner).toBeHidden()
          return '新预览使用不同授权，根目录再次单独询问，背景已恢复，未显示根级图。'
        },
        ['M083/resources/reopen']
      )
      await proof.check(
        retry,
        '重载同一预览，插图显示为 32 × 24，根级图仍不可见，标题和背景保留。',
        web,
        async () => {
          const id = await pane.getAttribute('data-browser-page-viewport-id')
          expect(id).toBeTruthy()
          mkdirSync(join(root, 'figures'))
          writeFileSync(join(root, 'figures', 'card.png'), visible)
          await pane.getByRole('button', { name: /^(重新加载预览|Reload preview)$/i }).click()
          await check(true)
          await expect(pane).toHaveAttribute('data-browser-page-viewport-id', id!)
          return '原预览重新请求三份资源，插图尺寸为 32 × 24，背景仍为蓝色，根级图无内容。'
        },
        ['M083/resources/retry']
      )
      await proof.check(
        publish,
        '发布请求和回环服务正文包含插图。根级图只有原引用，未上传图像内容。测试拦截成功回复，窗口应提示分享失败。',
        web,
        () => publishReview(electronApp, page, title, visible, hidden),
        ['M106/remote/denied']
      )
    } finally {
      await proof.close()
    }
  } finally {
    await pairing.revoke()
  }
}
