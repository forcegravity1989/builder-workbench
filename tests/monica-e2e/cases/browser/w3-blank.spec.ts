import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { ensureTerminalVisible } from '../../../e2e/desktop/renderer-probes/store'
import { ORCA_BROWSER_PARTITION } from '../../../../src/shared/browser/browser-session-partition'
import { W3_ACCOUNT_STATUS_CHANGED_CHANNEL } from '../../../../src/shared/w3-account'
import { evidence, test } from '../../support/evidence'
import { pointNotes } from '../../support/point-notes'

// Keep an unexpected third partition from reaching a real host.
test.use({
  workbenchAppExtraArgs: [
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost',
    '--no-proxy-server'
  ]
})

test(
  'M192-01 · 在空白页首次输入内网地址，第一条网页请求就使用 W3 账户',
  {
    annotation: [
      ...pointNotes('M192', ['blank']),
      { type: '场景', description: '本机共享浏览范围，先开空白页，再从地址栏访问内网子域。' },
      { type: '环境', description: '本机工作树' },
      {
        type: '前提',
        description: '隔离桌面用临时浏览器配置模拟 W3 已登录通知，两种配置均在本机应答网页请求。'
      },
      {
        type: '范围',
        description: '核对原标签配置、首个文档请求和落地页。未验真实登录、内网服务或其他打开方式。'
      }
    ]
  },
  async ({ workbenchPage: page, electronApp }, info) => {
    await ensureTerminalVisible(page)
    const profile = await page.evaluate(() =>
      window.api.browser.sessionCreateProfile({ scope: 'isolated', label: 'W3 测试账户' })
    )
    if (!profile || profile.partition === ORCA_BROWSER_PARTITION) {
      throw new Error('需要独立的测试配置')
    }
    const url = 'https://monica-fixture.huawei.com/first'
    const win = await electronApp.browserWindow(page)
    const proof = await evidence(page, info)
    // Both partitions serve the same local document. Only the main process records which was used.
    const probe = await electronApp.evaluateHandle(
      ({ session }, { normal, w3, url }) => {
        const requests: string[] = []
        const protocols = [normal, w3].map((id) => session.fromPartition(id).protocol)
        for (const [index, protocol] of protocols.entries()) {
          protocol.handle('https', (request) => {
            if (request.url !== url) {
              return new Response('', { status: 404 })
            }
            requests.push(index === 0 ? '默认' : 'W3')
            return new Response('<meta charset="utf-8"><main>内网测试页</main>', {
              headers: { 'content-type': 'text/html', 'cache-control': 'no-store' }
            })
          })
        }
        return {
          requests,
          close: () => protocols.forEach((protocol) => protocol.unhandle('https'))
        }
      },
      { normal: ORCA_BROWSER_PARTITION, w3: profile.partition, url }
    )
    try {
      await win.evaluate(
        (window, { channel, profile }) =>
          window.webContents.send(channel, {
            state: 'signed-in',
            identity: null,
            sessionProfileId: profile.id,
            sessionPartition: profile.partition
          }),
        { channel: W3_ACCOUNT_STATUS_CHANGED_CHANNEL, profile }
      )
      const pane = page.locator('[data-browser-overlay-tab-id]:visible')
      const address = pane.locator('[data-orca-browser-address-bar="true"]')
      const current = () =>
        page.evaluate(() => {
          const state = window.__store!.getState()
          const tabs = state.browserTabsByWorktree[state.activeWorktreeId!] ?? []
          const tab = tabs.find((item) => item.id === state.activeBrowserTabId)
          return {
            count: tabs.length,
            id: tab?.id,
            page: tab?.activePageId,
            profile: tab?.sessionProfileId,
            partition: tab?.sessionPartition
          }
        })
      expect((await current()).count).toBe(0)
      await proof.check(
        '新建空白浏览器标签页',
        '只有一个浏览器标签，仍使用默认配置。',
        address,
        async () => {
          await page
            .locator('button[data-contextual-tour-target="tab-create-menu"]:visible')
            .click()
          await page
            .locator('[data-create-row-item="browser"]:visible')
            .or(page.getByRole('menuitem', { name: /新浏览器选项卡|New Browser Tab/i }))
            .click()
          await expect(address).toBeVisible()
          await expect.poll(current).toMatchObject({
            count: 1,
            id: expect.any(String),
            page: expect.any(String),
            profile: null,
            partition: null
          })
          expect(await probe.evaluate((p) => p.requests)).toEqual([])
          return '空白页使用默认配置，尚未请求目标网页。'
        }
      )
      const before = await current()
      await proof.check(
        '在地址栏输入内网地址并按回车',
        '原标签切换为 W3，目标网页只收到一次来自 W3 的请求并显示正文。',
        pane,
        async () => {
          await address.fill(url)
          await address.press('Enter')
          const web = pane.locator('webview:visible')
          await expect.poll(() => probe.evaluate((p) => p.requests)).toEqual(['W3'])
          await expect.poll(current).toEqual({
            ...before,
            profile: profile.id,
            partition: profile.partition
          })
          await expect(web).toHaveAttribute('partition', profile.partition)
          await expect
            .poll(() =>
              web.evaluate((guest: Electron.WebviewTag) =>
                guest.executeJavaScript('document.querySelector("main")?.innerText')
              )
            )
            .toBe('内网测试页')
          expect(await web.evaluate((guest: Electron.WebviewTag) => guest.getURL())).toBe(url)
          const requests = await probe.evaluate((p) => p.requests)
          expect(requests).toEqual(['W3'])
          return `原标签和页面未变，显示「内网测试页」。请求顺序为 ${requests.join('、')}。`
        }
      )
    } finally {
      await probe.evaluate((p) => p.close())
      await probe.dispose()
      await win.dispose()
      await proof.close()
    }
  }
)
