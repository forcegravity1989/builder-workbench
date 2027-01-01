import { randomUUID } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import type { Server } from 'node:http'
import type { Socket } from 'node:net'
import { join } from 'node:path'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import {
  launchHeadlessPairedRuntimeHost,
  type HeadlessPairedRuntimeHost
} from '../../../e2e/app-fixtures/headless-paired-runtime-host'
import { launchPairedWebClient } from '../../../e2e/remote/paired-runtime/client-hosts/paired-electron-client'
import { callEnvironment } from '../../../layout-owner-e2e/helpers/paired-host-terminal'
import { evidence } from '../../support/evidence'
import { verifyRuntimeListener } from '../../support/loopback'
import { projectTest } from '../../support/project-links'
import { handleStatusNotice } from '../../support/status-notice'
import { pointNotes } from '../../support/point-notes'

// Page reload fetches static files from the same port. Count upgrades only, including
// transient attempts. Never retain request headers, pairing URLs or frame contents.
async function watchUpgrades(host: HeadlessPairedRuntimeHost) {
  const handle = await host.app.evaluateHandle((_, port) => {
    if (!('_getActiveHandles' in process) || typeof process._getActiveHandles !== 'function') {
      throw new Error('无法检查主机监听')
    }
    const handles: Server[] = process._getActiveHandles()
    const servers = handles.filter((s) => {
      if (!s.listening || typeof s.address !== 'function') {
        return false
      }
      const addr = s.address()
      return addr && typeof addr !== 'string' && addr.address === '127.0.0.1' && addr.port === port
    })
    if (servers.length !== 1) {
      throw new Error('无法定位唯一回环服务')
    }
    const server = servers[0]
    const counts = { upgrades: 0, active: 0 }
    function record(_request: unknown, socket: Socket) {
      counts.upgrades++
      counts.active++
      socket.once('close', () => counts.active--)
    }
    server.prependListener('upgrade', record)
    return () => {
      if (!server.listening || !server.listeners('upgrade').includes(record)) {
        throw new Error('连接记录失效')
      }
      return { ...counts }
    }
  }, host.pinnedPort)
  return () => handle.evaluate((read) => read())
}

const test = projectTest.extend<{
  host: HeadlessPairedRuntimeHost
  counts: Awaited<ReturnType<typeof watchUpgrades>>
}>({
  host: async ({ projects }, provide) => {
    test.skip(process.env.MONICA_E2E_PAIRED !== '1', '需显式选择回环配对用例')
    test.skip(process.platform !== 'win32', '使用 Windows 隔离配置')
    const host = await launchHeadlessPairedRuntimeHost({
      pinnedServePort: true,
      loopbackOnly: true
    })
    try {
      await verifyRuntimeListener(
        host.userDataDir,
        await host.app.evaluate(() => process.pid),
        host.pinnedPort
      )
      if (
        !host.offer.webClientUrl ||
        new URL(host.offer.webClientUrl).origin !== `http://127.0.0.1:${host.pinnedPort}`
      ) {
        throw new Error('需要包含网页客户端的本机回环服务')
      }
      await host.client.call('repo.add', {
        path: projects.A,
        kind: 'git',
        displayName: '网页重连项目'
      })
      await provide(host)
    } finally {
      await host.dispose()
    }
  },
  counts: async ({ host }, provide) => provide(await watchUpgrades(host)),
  workbenchPage: async ({ host, counts }, provide) => {
    expect(await counts()).toEqual({ upgrades: 0, active: 0 })
    const client = await launchPairedWebClient(host.app, host.offer)
    try {
      await provide(client.page)
    } finally {
      await client.dispose()
    }
  }
})
test.use({ trace: 'off' })

const hold = '网页断开服务器，在原标签页重新加载'
const connect = '主动连接并读取断开期间写入的测试文件'
const ids = ['M085/hold/web']
test(
  'M085-06 · 网页手动断开后刷新保持离线，主动连接恢复文件访问',
  {
    annotation: [
      ...pointNotes('M085', { 'hold/web': [hold, connect] }),
      { type: '环境', description: '本机双进程' },
      { type: '场景', description: '同一网页浏览器先断开再刷新，最后主动恢复。' },
      {
        type: '前提',
        description: 'Windows 回环服务提供网页客户端，独立浏览器分区配对一个临时项目。'
      },
      {
        type: '范围',
        description:
          '仅验证内置网页客户端与本机服务。主机统计 WebSocket 握手，刷新静态资源不计入重连。'
      }
    ]
  },
  async ({ workbenchPage: page, projects, host, counts }, info) => {
    info.setTimeout(180000)
    const list = async () =>
      (await host.client.call<{ worktrees: { id: string }[] }>('worktree.list', {})).result
        .worktrees
    await expect.poll(list).toHaveLength(1)
    const [tree] = await list()
    const records = () =>
      page.evaluate(async () =>
        (await window.api.runtimeEnvironments.list()).map((r) => ({
          id: r.id,
          held: r.reconnectOnLaunch === false
        }))
      )
    const initial = await records()
    expect(initial).toHaveLength(1)
    const [{ id }] = initial
    expect(initial[0].held).toBe(false)
    const row = page.locator(`[data-settings-section="${id}"]`)
    const online = row.getByText(/^(已连接|Connected)$/)
    const retry = row.getByRole('button', { name: /^(连接|Connect|重试|Retry)$/ })
    const settings = async () => {
      // Production web bundles do not expose the test store. The two rails differ at build time.
      const account = page.locator('[data-app-rail-item="account"]:visible')
      const direct = page
        .locator('.workbench-navigation__utilities:visible')
        .getByRole('button', { name: /^(设置|Settings)$/ })
      await expect(account.or(direct)).toBeVisible({ timeout: 30000 })
      if (await account.isVisible()) {
        await account.click()
        await page.getByRole('menuitem', { name: /^(设置|Settings)/ }).click()
      } else {
        await direct.click()
      }
      await page
        .locator('[data-settings-sidebar]')
        .getByRole('button', { name: /^(远程 Orca 服务器|Remote Orca Servers)$/ })
        .click()
      await expect(row).toBeVisible({ timeout: 30000 })
    }
    await handleStatusNotice(page)
    await settings()
    await expect(online).toBeVisible()
    const first = await counts()
    expect(first.active).toBeGreaterThan(0)
    const proof = await evidence(page, info)
    try {
      await proof.check(
        hold,
        '刷新后仍是原服务器，断开偏好保留，主机没有新的连接尝试。',
        row,
        async () => {
          await row.getByRole('button', { name: /更多操作|More actions for/ }).click()
          await page.getByRole('menuitem', { name: /^(断开连接|Disconnect)$/ }).click()
          await expect(retry).toBeEnabled()
          await expect.poll(records).toEqual([{ id, held: true }])
          await expect.poll(counts).toEqual({ upgrades: first.upgrades, active: 0 })
          await page.reload({ waitUntil: 'load' })
          await settings()
          await expect(retry).toBeEnabled()
          expect(await records()).toEqual([{ id, held: true }])
          expect(await counts()).toEqual({ upgrades: first.upgrades, active: 0 })
          return `刷新前后主机累计握手均为 ${first.upgrades}，当前活动连接为零，原记录仍标记手动断开。`
        },
        ids
      )
      await proof.check(
        connect,
        '主机新增连接，读取原项目中新写入的随机内容。',
        row,
        async () => {
          const marker = randomUUID()
          const relativePath = 'web-reconnect.txt'
          writeFileSync(join(projects.A, relativePath), marker, { flag: 'wx' })
          expect(await counts()).toEqual({ upgrades: first.upgrades, active: 0 })
          await retry.click()
          await expect(online).toBeVisible({ timeout: 30000 })
          expect(await records()).toEqual([{ id, held: false }])
          const current = await counts()
          expect(current.active).toBeGreaterThan(0)
          expect(current.upgrades).toBeGreaterThan(first.upgrades)
          expect(
            await callEnvironment(page, id, 'files.read', {
              worktree: `id:${tree.id}`,
              relativePath
            })
          ).toMatchObject({ content: marker })
          return `主机新增 ${current.upgrades - first.upgrades} 次握手，原工作树文件与断开后写入的随机内容一致。`
        },
        ids
      )
    } finally {
      await proof.close()
    }
  }
)
