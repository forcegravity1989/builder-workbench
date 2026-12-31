import { randomUUID } from 'node:crypto'
import { unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { ElectronApplication, Page } from '@stablyai/playwright-test'
import {
  claudeTranscriptLines,
  enableNativeChatSetting,
  seedClaudeProviderSession,
  toggleTerminalTabToChatView
} from '../../../e2e/agents/session-fixtures/native-chat-transcript-fixture'
import { waitForActivePaneHookDescriptor } from '../../../e2e/terminal/input/terminal-active-pane'
import { terminalLinks } from '../../support/terminal-links'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { ensureTerminalVisible } from '../../../e2e/desktop/renderer-probes/store'
import { ORCA_BROWSER_PARTITION } from '../../../../src/shared/browser/browser-session-partition'
import { W3_ACCOUNT_STATUS_CHANGED_CHANNEL } from '../../../../src/shared/w3-account'
import { evidence, test } from '../../support/evidence'
import { pointNotes } from '../../support/point-notes'

// Keep an unmonitored partition from reaching a real host.
test.use({
  // Disable the real login bridge so it cannot supersede the isolated sign-in event.
  workbenchAppExtraEnv: { ORCA_W3_LOGIN_URL: 'invalid-for-isolated-test' },
  workbenchAppExtraArgs: [
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost',
    '--no-proxy-server'
  ]
})

const url = 'https://monica-fixture.huawei.com/first'
const outside = 'https://huawei.com.example.invalid/start'
const inside = 'https://docs.huawei.com/guide'
const bound = 'https://docs.huawei.com/bound'
const chat = 'https://docs.huawei.com/chat'
const pages: Record<string, string> = {
  [url]: '内网测试页',
  [outside]: `<a href="${inside}" style="display:block;height:140px;font-size:30px">查看内网手册</a>`,
  [inside]: '内网手册',
  [bound]: '仓库资料',
  [chat]: '聊天资料'
}

async function prepareBrowser(page: Page, electronApp: ElectronApplication, worktreeId?: string) {
  await ensureTerminalVisible(page)
  expect(await page.evaluate(async () => (await window.api.w3Account.status()).state)).toBe(
    'unconfigured'
  )
  const profile = await page.evaluate(() =>
    window.api.browser.sessionCreateProfile({ scope: 'isolated', label: 'W3 测试账户' })
  )
  if (!profile || profile.partition === ORCA_BROWSER_PARTITION) {
    throw new Error('需要独立的测试配置')
  }
  const managed = worktreeId
    ? await page.evaluate(
        (id) =>
          window.api.browser.sessionEnsureManagedProfile({
            owner: { kind: 'worktree', id },
            label: '工作树测试配置'
          }),
        worktreeId
      )
    : null
  if (managed) {
    expect(managed.owner).toEqual({ kind: 'worktree', id: worktreeId })
    expect([ORCA_BROWSER_PARTITION, profile.partition]).not.toContain(managed.partition)
  }
  const win = await electronApp.browserWindow(page)
  // All partitions serve the same local document. Only the main process records which was used.
  const probe = await electronApp.evaluateHandle(
    ({ session }, { partitions, pages }) => {
      const requests: { url: string; account: string }[] = []
      const protocols = partitions.map(({ id }) => session.fromPartition(id).protocol)
      for (const [index, protocol] of protocols.entries()) {
        protocol.handle('https', (request) => {
          const content = pages[request.url]
          if (!content) {
            return new Response('', { status: 404 })
          }
          requests.push({ url: request.url, account: partitions[index].account })
          return new Response(`<meta charset="utf-8"><main>${content}</main>`, {
            headers: { 'content-type': 'text/html', 'cache-control': 'no-store' }
          })
        })
      }
      return {
        requests,
        close: () => protocols.forEach((protocol) => protocol.unhandle('https'))
      }
    },
    {
      partitions: [
        { id: ORCA_BROWSER_PARTITION, account: '默认' },
        { id: profile.partition, account: 'W3' },
        ...(managed ? [{ id: managed.partition, account: '工作树' }] : [])
      ],
      pages
    }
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
    return {
      profile,
      managed,
      pane,
      requests: (target: string) =>
        probe.evaluate(
          (p, target) => p.requests.filter((r) => r.url === target).map((r) => r.account),
          target
        ),
      close: async () => {
        await probe.evaluate((p) => p.close())
        await probe.dispose()
        await win.dispose()
      }
    }
  } catch (error) {
    await probe.evaluate((p) => p.close())
    await probe.dispose()
    await win.dispose()
    throw error
  }
}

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
    const { profile, pane, requests: readRequests, close } = await prepareBrowser(page, electronApp)
    const proof = await evidence(page, info)
    try {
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
            partition: tab?.sessionPartition ?? null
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
          expect(await readRequests(url)).toEqual([])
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
          await expect.poll(() => readRequests(url)).toEqual(['W3'])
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
          const requests = await readRequests(url)
          expect(requests).toEqual(['W3'])
          return `原标签和页面未变，显示「内网测试页」。请求顺序为 ${requests.join('、')}。`
        }
      )
    } finally {
      await close()
      await proof.close()
    }
  }
)

const external = '从终端打开域名相似的外站'
const follow = '在外站正文点击内网手册'
const terminal = '回终端从同一网址另开内网手册'
const scoped = '在工作树独立配置下从终端再开同一内网手册'
const repository = '项目绑定默认配置后从终端打开仓库资料'
const message = '取消仓库绑定后从聊天回复打开内网资料'

test(
  'M192-02 · 从终端和聊天新开内网页使用 W3，页内跳转、独立工作树和仓库绑定保留各自配置',
  {
    annotation: [
      ...pointNotes('M192', {
        'links/external': external,
        'priority/page': [external, follow],
        'links/terminal': terminal,
        'links/reuse': [follow, terminal],
        'priority/private': [terminal, scoped],
        'priority/repository': [terminal, repository],
        'links/chat': message
      }),
      {
        type: '场景',
        description: '先从外站跳转到内网，再从终端打开同一地址，对照共享和工作树独立配置下的请求。'
      },
      { type: '环境', description: '本机工作树' },
      {
        type: '前提',
        description:
          '起初使用共享范围。测试预建工作树配置，通过设置切换范围。隔离配置模拟 W3 登录通知，网页本机应答，终端输出和聊天记录使用合成数据。'
      },
      {
        type: '范围',
        description:
          '核对同网址在默认、W3、独立工作树配置下分开打开及仓库绑定优先级。未验按仓库隔离、同配置主动复用、显式选择、真实登录与模型回复。'
      }
    ]
  },
  async (
    { workbenchPage: page, electronApp, seededRepoPath, registerPostElectronShutdownCleanup },
    info
  ) => {
    await ensureTerminalVisible(page)
    const { paneKey, worktreeId } = await waitForActivePaneHookDescriptor(page)
    const { profile, managed, pane, requests, close } = await prepareBrowser(
      page,
      electronApp,
      worktreeId
    )
    const proof = await evidence(page, info)
    try {
      const [tabId] = paneKey.split(':')
      const original = page.locator(`[data-tab-id="${tabId}"]`)
      const click = await terminalLinks(page, [outside, inside, bound])
      await page.evaluate(() =>
        window.__store!.getState().updateSettingsOrThrow({
          terminalLinkActionPopoverEnabled: true,
          openLinksInAppPlacement: 'tab',
          openLinksAndPreviewsInSideTab: false
        })
      )
      const web = pane.locator('webview:visible')
      const chooseBrowser = async (target: string) => {
        const menu = page.locator('[data-link-action-popover]')
        await expect(menu.locator('[data-terminal-link-destination]')).toHaveAttribute(
          'title',
          target
        )
        await menu
          .locator('button span[title]')
          .filter({ hasText: /^(Orca|Monica) ?(浏览器|Browser)$/i })
          .click()
        await expect(menu).toBeHidden()
      }
      const tabs = () =>
        page.evaluate((tree) => {
          const state = window.__store!.getState()
          return (state.browserTabsByWorktree[tree] ?? []).map((t) => ({
            id: t.id,
            active: t.id === state.activeBrowserTabId,
            page: t.activePageId,
            url: t.url,
            profile: t.sessionProfileId
          }))
        }, worktreeId)
      const verify = async (target: string, text: string, expected: string[]) => {
        await expect.poll(() => requests(target)).toEqual(expected)
        const account = expected.at(-1)
        const selected = account === '工作树' ? managed : account === 'W3' ? profile : null
        await expect(web).toHaveAttribute(
          'partition',
          selected?.partition ?? ORCA_BROWSER_PARTITION
        )
        await expect
          .poll(() => web.evaluate((guest: Electron.WebviewTag) => guest.getURL()))
          .toBe(target)
        await expect
          .poll(() =>
            web.evaluate((guest: Electron.WebviewTag) =>
              guest.executeJavaScript('document.querySelector("main")?.innerText')
            )
          )
          .toBe(text)
        const active = async () => (await tabs()).find((t) => t.active)
        await expect.poll(active).toMatchObject({
          url: target,
          profile: selected?.id ?? null,
          page: expect.any(String)
        })
        const row = (await active())!
        await expect(pane).toHaveAttribute('data-browser-overlay-tab-id', row.id)
        expect(await requests(target)).toEqual(expected)
        return row
      }
      expect(await tabs()).toEqual([])
      await proof.check(
        external,
        '域名只在开头含 huawei.com，外站请求使用默认配置。',
        pane,
        async () => {
          await click(outside)
          await chooseBrowser(outside)
          await verify(outside, '查看内网手册', ['默认'])
          return '显示「查看内网手册」，请求配置为默认。'
        },
        ['M192/links/external', 'M192/priority/page']
      )
      const [outer] = await tabs()
      await proof.check(
        follow,
        '同一标签进入内网页，仍用默认配置。',
        pane,
        async () => {
          const zoom = await web.evaluate((guest: Electron.WebviewTag) => guest.getZoomFactor())
          await web.click({ position: { x: 48 * zoom, y: 32 * zoom } })
          const row = await verify(inside, '内网手册', ['默认'])
          expect(row).toEqual({ ...outer, url: inside })
          expect(await tabs()).toHaveLength(1)
          return '原标签显示「内网手册」，首个请求使用默认配置。'
        },
        ['M192/priority/page', 'M192/links/reuse']
      )
      await proof.check(
        terminal,
        '同网址新增 W3 标签，默认配置下的原标签不变。',
        pane,
        async () => {
          await original.click()
          await click(inside)
          await chooseBrowser(inside)
          const row = await verify(inside, '内网手册', ['默认', 'W3'])
          expect(row.id).not.toBe(outer.id)
          expect(await tabs()).toHaveLength(2)
          expect(await tabs()).toContainEqual({ ...outer, url: inside, active: false })
          return '两个标签均为内网手册，原标签保留默认配置，新标签的请求使用 W3。'
        },
        [
          'M192/links/terminal',
          'M192/links/reuse',
          'M192/priority/private',
          'M192/priority/repository'
        ]
      )
      const setScope = async (scope: 'shared' | 'worktree') => {
        const actual = await page.evaluate(async (browserProfileScope) => {
          await window.__store!.getState().updateSettingsOrThrow({ browserProfileScope })
          return window.__store!.getState().settings?.browserProfileScope
        }, scope)
        expect(actual).toBe(scope)
      }
      const existing = await tabs()
      await setScope('worktree')
      await proof.check(
        scoped,
        '新标签使用工作树配置请求手册，已有默认和 W3 标签保持原样。',
        pane,
        async () => {
          await original.click()
          await click(inside)
          await chooseBrowser(inside)
          const row = await verify(inside, '内网手册', ['默认', 'W3', '工作树'])
          expect(row.profile).toBe(managed!.id)
          const after = await tabs()
          expect(after).toHaveLength(3)
          for (const tab of existing) {
            expect(after).toContainEqual({ ...tab, active: false })
          }
          return '手册的三次请求依次使用默认、W3、工作树配置，原两个标签及其页面和配置未变。'
        },
        ['M192/priority/private']
      )
      await setScope('shared')
      const bind = async (browserProfileId: string | null) => {
        await page.evaluate(async (browserProfileId) => {
          const state = window.__store!.getState()
          await state.updateRepo(state.activeRepoId!, { browserProfileId })
        }, browserProfileId)
        await expect
          .poll(() =>
            page.evaluate(() => {
              const s = window.__store!.getState()
              return s.repos.find((r) => r.id === s.activeRepoId)?.browserProfileId ?? null
            })
          )
          .toBe(browserProfileId)
      }
      await proof.check(
        repository,
        '同一终端再开内网地址，项目绑定的默认配置优先。',
        pane,
        async () => {
          await original.click()
          await bind('default')
          await click(bound)
          await chooseBrowser(bound)
          await verify(bound, '仓库资料', ['默认'])
          return '仓库绑定为默认，仓库资料的请求也使用默认配置。'
        },
        ['M192/priority/repository']
      )
      await original.click()
      await bind(null)
      const sessionId = randomUUID()
      const transcriptPath = path.join(seededRepoPath, `${sessionId}.jsonl`)
      await writeFile(
        transcriptPath,
        claudeTranscriptLines({
          sessionId,
          userText: '请提供资料。',
          assistantText: `[查看聊天资料](${chat})`
        }),
        { flag: 'wx' }
      )
      registerPostElectronShutdownCleanup(() => unlink(transcriptPath))
      await enableNativeChatSetting(page)
      await seedClaudeProviderSession(page, { paneKey, worktreeId, sessionId, transcriptPath })
      await toggleTerminalTabToChatView(page, { tabId, worktreeId })
      const link = page
        .locator(`[data-terminal-overlay-tab-id="${tabId}"] [data-native-chat-window] a`)
        .filter({ hasText: '查看聊天资料' })
      await expect(link).toBeVisible({ timeout: 30000 })
      await proof.check(
        message,
        '聊天链接在内置浏览器中使用 W3 请求并显示聊天资料。',
        pane,
        async () => {
          await link.click()
          await chooseBrowser(chat)
          await verify(chat, '聊天资料', ['W3'])
          return '聊天资料正文已打开，请求使用 W3。'
        },
        ['M192/links/chat']
      )
    } finally {
      await close()
      await proof.close()
    }
  }
)
