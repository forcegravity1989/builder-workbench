import { readFileSync, writeFileSync } from 'node:fs'
import type { Server, Socket } from 'node:net'
import path from 'node:path'
import type { Page } from '@playwright/test'
import {
  launchHeadlessPairedRuntimeHost,
  type HeadlessPairedRuntimeHost
} from '../../../e2e/app-fixtures/headless-paired-runtime-host'
import { selectPairedRuntimeEnvironment } from '../../../e2e/app-fixtures/paired-client-runtime-environment'
import { z } from 'zod'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { callEnvironment } from '../../../layout-owner-e2e/helpers/paired-host-terminal'
import { evidence } from '../../support/evidence'
import { withLocalDesktop, type LocalDesktop } from '../../support/local-desktop'
import { verifyRuntimeListener } from '../../support/loopback'
import { pointNotes } from '../../support/point-notes'
import { projectTest } from '../../support/project-links'
import { handleStatusNotice } from '../../support/status-notice'

const test = projectTest.extend<{ host: HeadlessPairedRuntimeHost; desktop: LocalDesktop }>({
  host: async ({ projects }, provideFixture) => {
    test.skip(process.env.MONICA_E2E_PAIRED !== '1', '需显式选择本机双进程用例')
    test.skip(process.platform !== 'win32', '使用 Windows 隔离桌面和系统存储')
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
      await host.client.call('repo.add', {
        path: projects.A,
        kind: 'git',
        displayName: '重连测试项目'
      })
      await provideFixture(host)
    } finally {
      await host.dispose()
    }
  },
  desktop: async ({ host }, provideFixture, info) => {
    // Keep the listener alive until the last client process has exited.
    expect(host.pinnedPort).toBeGreaterThan(0)
    await withLocalDesktop(info, provideFixture)
  },
  workbenchPage: async ({ desktop }, provideFixture) => provideFixture(desktop.page)
})
test.use({ trace: 'off' })

// A status snapshot misses a short-lived reconnect. Observe every accept on this throwaway
// server after the listener checks, without recording request bytes or pairing material.
async function watchConnections(host: HeadlessPairedRuntimeHost) {
  const probe = await host.app.evaluateHandle((_, port) => {
    if (!('_getActiveHandles' in process) || typeof process._getActiveHandles !== 'function') {
      throw new Error('无法检查主机回环监听器')
    }
    const handles: Server[] = process._getActiveHandles()
    const servers = handles.filter((handle) => {
      if (!handle.listening || typeof handle.address !== 'function') {
        return false
      }
      const address = handle.address()
      return (
        address &&
        typeof address !== 'string' &&
        address.port === port &&
        address.address === '127.0.0.1'
      )
    })
    if (servers.length !== 1) {
      throw new Error('无法唯一定位主机的回环监听器')
    }
    const server = servers[0]
    const counts = { accepted: 0, active: 0 }
    function record(socket: Socket) {
      counts.accepted++
      counts.active++
      socket.once('close', () => counts.active--)
    }
    server.on('connection', record)
    return () => {
      if (!server.listening || !server.listeners('connection').includes(record)) {
        throw new Error('主机监听或连接观察已中断')
      }
      return { ...counts }
    }
  }, host.pinnedPort)
  return () => probe.evaluate((read) => read())
}

async function servers(page: Page) {
  await handleStatusNotice(page)
  await page.evaluate(() => {
    const state = window.__store!.getState()
    state.openSettingsTarget({ pane: 'servers', repoId: null })
    state.openSettingsPage()
  })
}

const disconnect = '在远程服务器原行的更多操作中点断开连接'
const held = '重启后打开设置，从实验性切到远程服务器'
const reconnect = '在原行点连接或重试，读取远程文件'
const resumed = '再次重启客户端并核对自动连接和文件'

test(
  'M085-01 · 手动断开后重启仍离线，主动连回后下次启动自动恢复',
  {
    annotation: [
      ...pointNotes('M085', {
        startup: held,
        'hold/desktop': [disconnect, held],
        'resume/connect': [reconnect, resumed]
      }),
      {
        type: '场景',
        description: '在远程服务器设置断开直连主机，重开后主动连接，再次重开验证自动恢复。'
      },
      { type: '环境', description: '本机双进程' },
      {
        type: '前提',
        description:
          'Windows 两份隔离配置，主机持续在线，仅有一个回环客户端。主机有一棵测试工作树。'
      },
      {
        type: '范围',
        description:
          '主机连续记录接入，客户端从原工作树读回文件。仅验证重启后设置能打开和切页，未测完整启动时长或设定性能阈值，未核对权限命令与操作重叠。未验编辑器展示、双机、网页、重新配对和旧版升级。'
      }
    ]
  },
  async ({ host, desktop, projects }, info) => {
    test.setTimeout(240000)
    const { result: status } = await host.client.call<{ runtimeId: string }>('status.get', {})
    expect(status.runtimeId).toBeTruthy()
    const list = async () =>
      (await host.client.call<{ worktrees: { id: string }[] }>('worktree.list', {})).result
        .worktrees
    await expect.poll(list, { timeout: 20000 }).toHaveLength(1)
    const [tree] = await list()
    expect(tree.id).toBeTruthy()
    const relativePath = 'reconnect-test.txt'
    const file = path.join(projects.A, relativePath)
    const first = desktop.page
    await verifyRuntimeListener(desktop.userDataDir, desktop.pid)
    expect(
      await first.evaluate(async () => (await window.api.runtimeEnvironments.list()).length)
    ).toBe(0)
    const counts = await watchConnections(host)
    const id = await selectPairedRuntimeEnvironment(first, {
      name: '重连测试机',
      pairingUrl: host.offer.pairingUrl,
      reusedProfile: false
    })
    const row = (page: Page) => page.locator(`[data-settings-section="${id}"]`)
    // In the server row both connect and retry call onConnect. Require the persisted
    // hold and host-side zero accepts independently of this presentation.
    const connect = (page: Page) =>
      row(page).getByRole('button', { name: /^(连接|Connect|重试|Retry)$/ })
    const checkRecord = async (page: Page, offline: boolean) => {
      await expect
        .poll(() =>
          page.evaluate(async () =>
            (await window.api.runtimeEnvironments.list()).map((entry) => ({
              id: entry.id,
              held: entry.reconnectOnLaunch === false
            }))
          )
        )
        .toEqual([{ id, held: offline }])
    }
    const online = async (page: Page) => {
      await expect
        .poll(
          () =>
            page.evaluate(
              (key) =>
                window.__store!.getState().runtimeStatusByEnvironmentId.get(key)?.status?.runtimeId,
              id
            ),
          { timeout: 30000 }
        )
        .toBe(status.runtimeId)
      await expect.poll(async () => (await counts()).active).toBeGreaterThan(0)
      await checkRecord(page, false)
    }
    const offline = async (page: Page) => {
      const status = row(page).getByText(
        page === first
          ? /^(已断开连接|Disconnected)$/
          : /^(已断开连接|Disconnected|无法访问|Unreachable)$/
      )
      await expect(status).toBeVisible()
      await expect(connect(page)).toBeEnabled()
      await checkRecord(page, true)
      await expect.poll(async () => (await counts()).active).toBe(0)
    }
    const read = async (page: Page, marker: string) => {
      writeFileSync(file, marker)
      const result = z.object({ content: z.string() }).parse(
        await callEnvironment(page, id, 'files.read', {
          worktree: `id:${tree.id}`,
          relativePath
        })
      )
      expect(result.content).toBe(readFileSync(file, 'utf8'))
      return result.content
    }
    const connected = /^(已连接|Connected)$/
    const restart = async () => {
      const page = await desktop.restart()
      await verifyRuntimeListener(desktop.userDataDir, desktop.pid)
      return page
    }

    await online(first)
    await servers(first)
    await expect(row(first).getByText(connected)).toHaveCount(1)
    await read(first, '首次配对')
    const initial = await counts()
    expect(initial.active).toBeGreaterThan(0)
    const before = await evidence(first, info)
    try {
      await before.check(
        disconnect,
        '原行变为已断开连接，主机不再有活动连接。',
        row(first),
        async () => {
          await row(first)
            .getByRole('button', { name: /更多操作|More actions for/ })
            .click()
          await first.getByRole('menuitem', { name: /^(断开连接|Disconnect)$/ }).click()
          await offline(first)
          const now = await counts()
          expect(now.accepted).toBe(initial.accepted)
          return `原行已断开，主机活动连接由 ${initial.active} 降至 ${now.active}。`
        },
        ['M085/hold/desktop']
      )
    } finally {
      await before.close()
    }

    const second = await desktop.restart()
    const after = await evidence(second, info)
    try {
      await after.check(
        held,
        '设置可切换，原主机仍离线，断开选择已保存。主动连接前，主机没有收到短暂连接。',
        row(second),
        async () => {
          await handleStatusNotice(second)
          const start = Date.now()
          await second.getByRole('button', { name: /^(设置|Settings)$/i }).click()
          const sidebar = second.locator('[data-settings-sidebar]')
          await sidebar.getByRole('button', { name: /^(实验性|Experimental)$/i }).click()
          await expect(
            second.getByRole('switch', { name: /^(切换应用栏|Toggle app rail)$/i })
          ).toBeVisible()
          await sidebar
            .getByText(/^(远程 (Orca|Monica) 服务器|Remote (Orca|Monica) Servers)$/i)
            .click()
          await expect(row(second)).toBeVisible()
          const elapsed = Date.now() - start
          await verifyRuntimeListener(desktop.userDataDir, desktop.pid)
          await offline(second)
          const now = await counts()
          expect(now.accepted).toBe(initial.accepted)
          return `从打开设置经过实验性页到远程服务器用时 ${elapsed} 毫秒。原行显示「${await row(
            second
          )
            .getByText(/^(已断开连接|Disconnected|无法访问|Unreachable)$/)
            .innerText()}」，可点「${await connect(second).innerText()}」。主机累计接入 ${initial.accepted} → ${now.accepted} 次。`
        },
        ['M085/startup', 'M085/hold/desktop']
      )
      await after.check(
        reconnect,
        '原行已连接，主机收到新连接，读回本轮标记。',
        row(second),
        async () => {
          expect((await counts()).accepted).toBe(initial.accepted)
          const action = await connect(second).innerText()
          await connect(second).click()
          await online(second)
          await expect(row(second).getByText(connected)).toHaveCount(1)
          const now = await counts()
          expect(now.accepted).toBeGreaterThan(initial.accepted)
          return `点击「${action}」后新增 ${now.accepted - initial.accepted} 次接入，原工作树读到「${await read(second, '主动连接')}」。`
        },
        ['M085/resume/connect']
      )
    } finally {
      await after.close()
    }
    const prior = await counts()
    const third = await restart()
    const final = await evidence(third, info)
    try {
      await final.check(
        resumed,
        '打开设置前已自动连回原主机，唯一原记录可读新内容。',
        row(third),
        async () => {
          await online(third)
          const now = await counts()
          expect(now.accepted).toBeGreaterThan(prior.accepted)
          await servers(third)
          await expect(row(third).getByText(connected)).toHaveCount(1)
          return `未点连接即新增 ${now.accepted - prior.accepted} 次接入，原工作树读到「${await read(third, '自动恢复')}」。`
        },
        ['M085/resume/connect']
      )
    } finally {
      await final.close()
    }
  }
)

test(
  'M085-02 · 主机短暂停服后自动连回，原工作树读到停服期间的新内容',
  {
    annotation: [
      ...pointNotes('M085', ['recover']),
      { type: '场景', description: '保持客户端在线，在原端口重启隔离主机并检查连接和文件。' },
      { type: '环境', description: '本机双进程' },
      {
        type: '前提',
        description: 'Windows 隔离桌面配对回环主机，只有一条主机记录和一棵远程工作树。'
      },
      {
        type: '范围',
        description: '只验原行状态与原工作树文件接口读回。未验物理断网、编辑器或跨机。'
      }
    ]
  },
  async ({ host, desktop, projects }, info) => {
    test.setTimeout(180000)
    const page = desktop.page
    await verifyRuntimeListener(desktop.userDataDir, desktop.pid)
    const list = async () =>
      (
        await host.client.call<{ worktrees: { id: string }[] }>('worktree.list', {})
      ).result.worktrees.map((w) => w.id)
    await expect.poll(list, { timeout: 20000 }).toHaveLength(1)
    const [tree] = await list()
    expect(tree).toBeTruthy()
    const relativePath = 'interrupted.txt'
    const file = path.join(projects.A, relativePath)
    writeFileSync(file, '停服前')
    const local = path.join(projects.B, relativePath)
    writeFileSync(local, '停服前')
    const id = await selectPairedRuntimeEnvironment(page, {
      name: '短时失联测试机',
      pairingUrl: host.offer.pairingUrl,
      reusedProfile: false
    })
    await servers(page)
    const row = page.locator(`[data-settings-section="${id}"]`)
    const online = async () => {
      const {
        result: { runtimeId }
      } = await host.client.call<{ runtimeId: string }>('status.get', {})
      expect(runtimeId).toBeTruthy()
      await expect(row.getByText(/^(已连接|Connected)$/)).toBeVisible({ timeout: 90000 })
      await expect
        .poll(() =>
          page.evaluate(
            (key) =>
              window.__store!.getState().runtimeStatusByEnvironmentId.get(key)?.status?.runtimeId,
            id
          )
        )
        .toBe(runtimeId)
      expect(
        await page.evaluate(async () =>
          (await window.api.runtimeEnvironments.list()).map((r) => r.id)
        )
      ).toEqual([id])
      expect(await list()).toEqual([tree])
      const result = z.object({ content: z.string() }).parse(
        await callEnvironment(page, id, 'files.read', {
          worktree: `id:${tree}`,
          relativePath
        })
      )
      expect(result.content).toBe(readFileSync(file, 'utf8'))
      return result.content
    }
    expect(await online()).toBe('停服前')
    const proof = await evidence(page, info)
    try {
      let failure: unknown
      await host.restartServeProcess({
        betweenProcesses: async () => {
          try {
            await proof.check(
              '暂停主机服务并改写原工作树文件',
              '原行显示失联，保留客户端和原配对。',
              row,
              async () => {
                const lost = row.getByText(/^(已断开连接|Disconnected|无法访问|Unreachable)$/)
                await expect(lost).toBeVisible({ timeout: 30000 })
                writeFileSync(file, '停服期间写入')
                expect(readFileSync(local, 'utf8')).toBe('停服前')
                expect(readFileSync(file, 'utf8')).toBe('停服期间写入')
                return `原行显示「${await lost.innerText()}」，主机文件已更新。`
              }
            )
          } catch (error) {
            failure = error
          }
        }
      })
      await verifyRuntimeListener(
        host.userDataDir,
        await host.app.evaluate(() => process.pid),
        host.pinnedPort
      )
      if (failure) {
        throw failure
      }
      await proof.check(
        '原端口恢复服务后等待客户端自行连回',
        '未点连接，原行恢复在线，无重复记录，原工作树返回新内容。',
        row,
        async () => {
          const content = await online()
          expect(content).toBe('停服期间写入')
          expect(readFileSync(local, 'utf8')).toBe('停服前')
          return `唯一原记录已连接，原工作树读到「${content}」。`
        }
      )
    } finally {
      await proof.close()
    }
  }
)
