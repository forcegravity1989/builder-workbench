import { ORCA_BROWSER_PARTITION } from '../../../../src/shared/browser/browser-session-partition'
import { W3_ACCOUNT_STATUS_CHANGED_CHANNEL } from '../../../../src/shared/w3-account'
import { ensureTerminalVisible } from '../../../e2e/desktop/renderer-probes/store'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { evidence, test } from '../../support/evidence'
import { pointNotes } from '../../support/point-notes'

const target = 'https://monica-fixture.huawei.com/explicit'
const start = '在空白标签输入测试地址，用 W3 打开网页'
const choose = '新建空白标签，切换到另一份配置，再输入相同地址'
const back = '返回原标签查看登录身份'

test.use({
  workbenchAppExtraEnv: { ORCA_W3_LOGIN_URL: 'invalid-for-isolated-test' },
  workbenchAppExtraArgs: [
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost',
    '--no-proxy-server'
  ]
})

test(
  'M192-03 · 为新标签单独选账号，打开同一内网页时原标签仍用 W3',
  {
    annotation: [
      ...pointNotes('M192', { 'priority/explicit': [start, choose, back] }),
      { type: '场景', description: '需要同时用两个账号查看同一个内网页，不想互相挤掉登录。' },
      { type: '环境', description: '本机工作树' },
      {
        type: '前提',
        description: '隔离桌面有两份独立的浏览配置，模拟 W3 登录，所有测试页面在本机应答。'
      },
      {
        type: '范围',
        description:
          '从工具栏使用的切换操作选择配置，核对每次请求使用的身份、正文和标签。未操作配置菜单或登录真实账号。'
      }
    ]
  },
  async ({ workbenchPage: page, electronApp }, info) => {
    await ensureTerminalVisible(page)
    const profiles = await page.evaluate(async () => {
      if ((await window.api.w3Account.status()).state !== 'unconfigured') {
        throw new Error('需要隔离账号')
      }
      return Promise.all(
        ['测试 W3', '测试访客'].map((label) =>
          window.api.browser.sessionCreateProfile({ scope: 'isolated', label })
        )
      )
    })
    const [w3, other] = profiles
    if (!w3 || !other) {
      throw new Error('缺少测试配置')
    }
    const partitions = [ORCA_BROWSER_PARTITION, w3.partition, other.partition]
    expect(new Set(partitions).size).toBe(3)
    // As in w3-blank, record every request by partition. Each local response shows the identity that actually sent it.
    const probe = await electronApp.evaluateHandle(
      ({ session }, { partitions, target }) => {
        const log: string[] = []
        const protocols = partitions.map((id) => session.fromPartition(id).protocol)
        protocols.forEach((protocol, index) => {
          const name = ['默认', 'W3', '访客'][index]
          protocol.handle('https', (request) => {
            if (request.url !== target) {
              return new Response('', { status: 404 })
            }
            log.push(name)
            return new Response(`<meta charset="utf-8"><main>${name}</main>`, {
              headers: { 'content-type': 'text/html', 'cache-control': 'no-store' }
            })
          })
        })
        return { log, close: () => protocols.forEach((p) => p.unhandle('https')) }
      },
      { partitions, target }
    )
    const proof = await evidence(page, info)
    try {
      const windowHandle = await electronApp.browserWindow(page)
      await windowHandle.evaluate(
        (win, { channel, id, partition }) =>
          win.webContents.send(channel, {
            state: 'signed-in',
            identity: null,
            sessionProfileId: id,
            sessionPartition: partition
          }),
        { channel: W3_ACCOUNT_STATUS_CHANGED_CHANNEL, id: w3.id, partition: w3.partition }
      )
      const pane = page.locator('[data-browser-overlay-tab-id]:visible')
      const address = pane.locator('[data-orca-browser-address-bar="true"]')
      const web = pane.locator('webview:visible')
      const blank = async () => {
        const previous = await page.evaluate(() => window.__store!.getState().activeBrowserTabId)
        await page.locator('button[data-contextual-tour-target="tab-create-menu"]:visible').click()
        await page
          .locator('[data-create-row-item="browser"]:visible')
          .or(page.getByRole('menuitem', { name: /新浏览器选项卡|New Browser Tab/i }))
          .click()
        await expect(address).toBeVisible()
        if (previous) {
          await expect(pane).not.toHaveAttribute('data-browser-overlay-tab-id', previous)
        }
        const id = await pane.getAttribute('data-browser-overlay-tab-id')
        if (!id) {
          throw new Error('没有新的网页标签')
        }
        await expect
          .poll(() =>
            page.evaluate((id) => {
              const s = window.__store!.getState()
              const tab = s.browserTabsByWorktree[s.activeWorktreeId!]?.find((t) => t.id === id)
              return tab && [tab.sessionProfileId ?? null, tab.sessionPartition ?? null]
            }, id)
          )
          .toEqual([null, null])
        await expect(address).toHaveValue('')
        return id
      }
      const visit = async () => {
        await address.fill(target)
        await address.press('Enter')
      }
      const check = async (id: string, account: 'W3' | '访客', log: string[]) => {
        await expect(pane).toHaveAttribute('data-browser-overlay-tab-id', id)
        await expect(web).toHaveAttribute(
          'partition',
          account === 'W3' ? w3.partition : other.partition
        )
        await expect
          .poll(() =>
            web.evaluate((guest: Electron.WebviewTag) =>
              guest.executeJavaScript('document.querySelector("main")?.innerText')
            )
          )
          .toBe(account)
        expect(await probe.evaluate((p) => p.log)).toEqual(log)
      }
      let original = ''
      await proof.check(
        start,
        '第一次请求使用 W3，页面显示 W3。',
        pane,
        async () => {
          original = await blank()
          await visit()
          await check(original, 'W3', ['W3'])
          return '首个标签只请求了一次，显示 W3。'
        },
        ['M192/priority/explicit']
      )
      await proof.check(
        choose,
        '新标签从第一次请求起使用访客身份，未先向 W3 发送。',
        pane,
        async () => {
          const second = await blank()
          expect(second).not.toBe(original)
          await page.evaluate(
            ({ id, profile, partition }) =>
              window.__store!.getState().switchBrowserTabProfile(id, profile, partition),
            { id: second, profile: other.id, partition: other.partition }
          )
          await expect
            .poll(() =>
              page.evaluate(() => {
                const s = window.__store!.getState()
                return s.browserTabsByWorktree[s.activeWorktreeId!]?.find(
                  (t) => t.id === s.activeBrowserTabId
                )?.sessionProfileId
              })
            )
            .toBe(other.id)
          await visit()
          await check(second, '访客', ['W3', '访客'])
          return '同一网址只新增一次访客请求，页面显示访客。'
        },
        ['M192/priority/explicit']
      )
      await proof.check(
        back,
        '原标签保留 W3 页面，两个标签仍分别使用自己的账号。',
        pane,
        async () => {
          await page.evaluate((id) => window.__store!.getState().setActiveBrowserTab(id), original)
          await check(original, 'W3', ['W3', '访客'])
          const active = await page.evaluate(() => {
            const s = window.__store!.getState()
            return s.browserTabsByWorktree[s.activeWorktreeId!]
              ?.map((t) => t.sessionProfileId)
              .sort()
          })
          expect(active).toEqual([w3.id, other.id].sort())
          return '原标签仍显示 W3。两个标签保留各自独立的账号。'
        },
        ['M192/priority/explicit']
      )
    } finally {
      await probe.evaluate((p) => p.close())
      await probe.dispose()
      await proof.close()
    }
  }
)
