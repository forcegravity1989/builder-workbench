import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createServer, type Server } from 'node:net'
import path from 'node:path'
import type { Page } from '@playwright/test'
import type { ElectronApplication } from '@stablyai/playwright-test'
import { encodePairingOffer } from '../../../src/shared/remote-runtime/pairing/pairing'
import { getPreferredPairingOffer } from '../../../src/shared/remote-runtime/host-catalog/runtime-environments'
import { listEnvironments } from '../../../src/shared/remote-runtime/host-store/runtime-environment-store-operations'
import { expect } from '../../e2e/app-fixtures/workbench-app'
import { test as base } from './evidence'
import { handleStatusNotice } from './status-notice'

// 只计回环连接，不实现配对、不接收消息。每台测试设备使用不同的临时地址和标识。
async function device(servers: Server[]) {
  let count = 0
  const server = createServer((socket) => {
    count++
    socket.destroy()
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  servers.push(server)
  const address = server.address()
  if (!address || typeof address === 'string' || address.address !== '127.0.0.1') {
    throw new Error('未取得本机回环地址')
  }
  const endpoint = `ws://127.0.0.1:${address.port}`
  const publicKeyB64 = randomBytes(32).toString('base64')
  const deviceToken = randomBytes(32).toString('base64url')
  return {
    endpoint,
    publicKeyB64,
    deviceToken,
    connections: () => count,
    code: (at = endpoint, personal = false) =>
      encodePairingOffer({
        v: 2,
        scope: 'runtime',
        endpoint: at,
        publicKeyB64,
        deviceToken,
        ...(personal ? {} : { accessMode: 'team-read' as const })
      })
  }
}

type Device = Awaited<ReturnType<typeof device>>
type Equipment = { first: Device; second: Device; own: Device; spare: Device }
export const test = base.extend<{ equipment: Equipment }>({
  equipment: async ({ registerPostElectronShutdownCleanup }, provideFixture) => {
    const servers: Server[] = []
    registerPostElectronShutdownCleanup(async () => {
      await Promise.all(
        servers.map(
          (server) =>
            new Promise<void>((resolve, reject) =>
              server.close((error) => (error ? reject(error) : resolve()))
            )
        )
      )
    })
    await provideFixture({
      first: await device(servers),
      second: await device(servers),
      own: await device(servers),
      spare: await device(servers)
    })
  }
})

const teams = [
  { groupId: '101', spaceId: '501', name: '研发组' },
  { groupId: '102', spaceId: '502', name: '交付组' }
]
export const member = (device: Device, name = '周青', id = 'abc123', at = device.endpoint) => ({
  name,
  member_id: id,
  identity_source: 'welink-cli',
  orca_endpoint: device.code(at)
})
type Member = ReturnType<typeof member>
type Publications = [Member[], Member[]]

export async function discovery(
  app: ElectronApplication,
  page: Page,
  equipment: Equipment,
  initial: Publications,
  personal?: string
) {
  const root = await app.evaluate(({ app }) => app.getPath('userData'))
  expect(listEnvironments(root).length).toBe(0)
  const directories = (entries: Publications) =>
    teams.map(({ groupId, spaceId }, index) => ({
      groupId,
      spaceId,
      currentMemberId: 'visitor001',
      fileId: null,
      directory: {
        schema_version: 1,
        identity_source: 'welink-cli',
        team_group_id: groupId,
        team_space_id: spaceId,
        projects: [],
        hosts: [member(equipment.own, '访客本机', 'visitor001'), ...entries[index]]
      }
    }))
  // 复用群绑定时的已读目录入口。只隔离群服务，设备匹配、保存和分组走原主进程。
  // 主动刷新会忽略预载目录，所以本夹具仅用于自动发现，不验证手动修复个人直连。
  const service = await app.evaluateHandle(({ ipcMain }, initial) => {
    type Request = {
      groupId: string
      spaceId: string
      additionalTeams?: { groupId: string; spaceId: string }[]
      automatic?: boolean
      refresh?: boolean
      missingNameGroupIds?: string[]
    }
    if (!('_invokeHandlers' in ipcMain) || !(ipcMain._invokeHandlers instanceof Map)) {
      throw new Error('无法读取测试应用的主进程处理器')
    }
    const handlers: Map<string, (ev: unknown, args: Request) => unknown> = ipcMain._invokeHandlers
    const sync = handlers.get('teamCollaboration:syncHosts')
    if (!sync) {
      throw new Error('未注册团队主机同步')
    }
    const state: {
      entries: typeof initial
      started: string[]
      done: string[]
      blocked: boolean
      release: null | (() => void)
      writes: number
    } = {
      entries: initial,
      started: [],
      done: [],
      blocked: false,
      release: null,
      writes: 0
    }
    const lookup = (r: Request) => {
      const entry = state.entries.find((e) => e.groupId === r.groupId && e.spaceId === r.spaceId)
      if (!entry) {
        throw new Error('测试目录外的群')
      }
      return entry
    }
    handlers.set('teamCollaboration:readDirectory', (_, r) => lookup(r))
    handlers.set('teamCollaboration:resolveMemberName', () => undefined)
    handlers.set('teamCollaboration:writeDirectory', () => {
      state.writes++
      throw new Error('群目录只读')
    })
    handlers.set('teamCollaboration:syncHosts', async (ev, r) => {
      if (r.missingNameGroupIds?.length || r.automatic === false || (r.refresh && !r.automatic)) {
        throw new Error('本例只支持已命名群的自动同步')
      }
      const preloadedDirectories = [r, ...(r.additionalTeams ?? [])].map(lookup)
      if (
        preloadedDirectories.length !== 2 ||
        preloadedDirectories[0] === preloadedDirectories[1]
      ) {
        throw new Error('需两个不同的群')
      }
      const kind = r.automatic ? 'menu' : 'startup'
      state.started.push(kind)
      if (state.blocked) {
        await new Promise<void>((resolve) => {
          state.release = resolve
        })
      }
      const args = { ...r, refresh: false, preloadedDirectories }
      const result = await sync(ev, args)
      state.done.push(kind)
      return result
    })
    return state
  }, directories(initial))
  if (personal) {
    await page.evaluate(
      async (args) => {
        await window.api.runtimeEnvironments.addFromPairingCode(args)
      },
      { name: personal, pairingCode: equipment.spare.code(undefined, true) }
    )
  }
  await page.evaluate(([a, b]) => {
    localStorage.setItem('bw:team-group-id', a.groupId)
    localStorage.setItem('bw:team-space-id', a.spaceId)
    localStorage.setItem('bw:team-name', a.name)
    localStorage.setItem('bw:team-bindings', JSON.stringify([b]))
  }, teams)
  await page.reload()
  await page.waitForFunction(() => window.__store?.getState().workspaceSessionReady)
  await handleStatusNotice(page)
  const menu = page
    .getByRole('menu')
    .filter({ has: page.getByRole('tablist', { name: '主机来源' }) })
  const trigger = page
    .locator('[data-workbench-rail]')
    .getByRole('button', { name: /^(远程主机连接状态|Remote host connection status)$/i })
  const refresh = menu.getByRole('button', { name: '刷新团队主机' })
  const search = menu.getByRole('searchbox', { name: '搜索成员或主机' })
  const rows = menu.locator('div[title*=" · "]')
  const calls = () =>
    service.evaluate((s) => ({ started: s.started, done: s.done, writes: s.writes }))
  async function complete() {
    await expect(refresh).toBeEnabled({ timeout: 20000 })
    const { started, done, writes } = await calls()
    expect(writes).toBe(0)
    expect(done).toEqual(started)
    expect(done.at(-1)).toBe('menu')
  }
  async function open(entries: Publications, block = false) {
    const n = await service.evaluate(
      (s, { entries, block }) => {
        s.entries = entries
        s.blocked = block
        return s.started.length
      },
      { entries: directories(entries), block }
    )
    await trigger.click()
    await expect.poll(async () => (await calls()).started.slice(n)).toEqual(['menu'])
    await (block ? expect(refresh).toBeDisabled() : complete())
  }
  async function finish() {
    await service.evaluate((s) => {
      s.blocked = false
      s.release?.()
      s.release = null
    })
    await complete()
  }
  async function close() {
    await search.fill('')
    await page.keyboard.press('Escape')
    await expect(menu).toBeHidden()
  }
  async function scope(name: string, labels: string[]) {
    const tab = menu.getByRole('tab', { name, exact: true })
    await tab.click()
    await expect(tab).toHaveAttribute('aria-selected', 'true')
    await expect
      .poll(() =>
        rows.evaluateAll((items) =>
          items.map((i) => (i.getAttribute('title') ?? '').split(' · ')[0]).sort()
        )
      )
      .toEqual(labels.toSorted())
    for (const label of labels) {
      await expect(rows.getByText(label, { exact: true })).toBeVisible()
    }
  }
  function read() {
    const { hosts }: { hosts: { environmentId: string; memberId: string }[] } = JSON.parse(
      readFileSync(path.join(root, 'workbench-team-hosts.json'), 'utf8')
    )
    return listEnvironments(root)
      .map((env) => {
        const offer = getPreferredPairingOffer(env)
        const pair = Object.entries(equipment).find(
          ([, device]) =>
            device.publicKeyB64 === offer.publicKeyB64 && device.deviceToken === offer.deviceToken
        )
        if (!pair) {
          throw new Error('出现未预期的配对或设备凭据变动')
        }
        return {
          device: pair[0],
          id: env.id,
          name: env.name,
          endpoint: offer.endpoint,
          access: offer.accessMode,
          held: env.reconnectOnLaunch === false,
          owner: hosts.find((h) => h.environmentId === env.id)?.memberId
        }
      })
      .sort((a, b) => a.device.localeCompare(b.device))
  }
  async function startup() {
    await expect.poll(async () => (await calls()).done, { timeout: 25000 }).toEqual(['startup'])
    expect((await calls()).writes).toBe(0)
    await expect(menu).toBeHidden()
  }
  return { startup, open, finish, close, scope, menu, search, refresh, read, trigger, rows }
}
