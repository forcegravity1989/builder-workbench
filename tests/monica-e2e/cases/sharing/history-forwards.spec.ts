import { randomUUID } from 'node:crypto'
import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { toRuntimeExecutionHostId } from '../../../../src/shared/execution-host/execution-host'
import {
  listEnvironments,
  removeEnvironment
} from '../../../../src/shared/remote-runtime/host-store/runtime-environment-store-operations'
import { reserveFreeLoopbackPort } from '../../../e2e/app-fixtures/headless-paired-runtime-host'
import { callStartupExecRuntime } from '../../../e2e/app-fixtures/startup-exec-readiness-oracle'
import { closeStreamingTerminals } from '../../../e2e/app-fixtures/streaming-terminal-cleanup'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { nodeTerminalCommand } from '../../../e2e/terminal/input/terminal-node-command'
import {
  createPairedHostTerminal,
  openPairedClientTab,
  readPairedPaneContent
} from '../../../layout-owner-e2e/helpers/paired-host-terminal'
import {
  mutateStoppedProfileState,
  readPersistedProfileState
} from '../../../layout-owner-e2e/helpers/persisted-profile-state'
import { evidence } from '../../support/evidence'
import { fullDesktopPair } from '../../support/full-desktop-pair'
import { withLocalDesktop, type LocalDesktop } from '../../support/local-desktop'
import { verifyRuntimeListener } from '../../support/loopback'
import { selectMain } from '../../support/paired-worktree'
import { pointNotes } from '../../support/point-notes'
import { test } from '../../support/read-only-pair'

const prepare = '访客分别连接乙、丙，打开各自终端并核对两个回环转发'
const both = '重启访客，按原主机编号复查两份会话、标签顺序与原端口响应'
const removed = '访客退出后仅从配对清单移除乙，再启动并核对历史、丙的布局和转发'
const active = 'M212/history/active'
const absent = 'M212/history/absent'
const remoteHost = '127.0.0.1'

async function labels(page: Page, tree: string) {
  return page.evaluate(
    (id) => (window.__store!.getState().tabsByWorktree[id] ?? []).map((tab) => tab.id),
    tree
  )
}

async function prepareHost(
  host: LocalDesktop,
  guest: LocalDesktop,
  repo: string,
  name: string,
  cleanup: (() => Promise<void>)[]
) {
  const repoName = await host.page.evaluate(async (path) => {
    const result = await window.api.repos.add({ path })
    if ('error' in result) {
      throw new Error('测试项目登记失败')
    }
    return result.repo.displayName
  }, repo)
  const tree = await selectMain(host.page, repoName, null)
  const pairing = await fullDesktopPair({ host, guest }, name)
  cleanup.push(pairing.revoke)
  const environmentId = await pairing.connect(false)
  const owner = toRuntimeExecutionHostId(environmentId)
  const page = guest.page
  expect(await selectMain(page, repoName, environmentId)).toBe(tree)
  const marker = randomUUID()
  const script = join(repo, 'history-marker.cjs')
  const remotePort = await reserveFreeLoopbackPort()
  writeFileSync(
    script,
    `require('node:http').createServer((_, res) => res.end('${marker}')).listen(${remotePort}, '127.0.0.1', () => console.log('${marker}'))`,
    { flag: 'wx' }
  )
  const tab = await createPairedHostTerminal(
    page,
    environmentId,
    tree,
    nodeTerminalCommand([script])
  )
  cleanup.push(() =>
    closeStreamingTerminals([tab.terminal], (method, terminal) =>
      callStartupExecRuntime(host.page, method, { terminal })
    )
  )
  await openPairedClientTab(page, tree, tab.webTabId)
  await expect
    .poll(() => readPairedPaneContent(page, tab.webTabId), { timeout: 30000 })
    .toContain(marker)
  const order = await labels(page, tree)
  expect(order).toContain(tab.webTabId)
  const localPort = await reserveFreeLoopbackPort()
  expect(localPort).not.toBe(remotePort)
  await page.evaluate((spec) => window.api.runtimeEnvironments.portForwards!.add(spec), {
    environmentId,
    remoteHost,
    remotePort,
    localPort,
    label: name
  })
  cleanup.push(async () => {
    if (guest.page.isClosed()) {
      return
    }
    await guest.page.evaluate(async (id) => {
      const api = window.api.runtimeEnvironments.portForwards!
      for (const entry of await api.list()) {
        if (entry.connectionId === id && !(await api.remove({ id: entry.id }))) {
          throw new Error('临时转发回收失败')
        }
      }
    }, environmentId)
  })
  const read = () => page.evaluate((id) => window.api.session.get(id), owner)
  await expect
    .poll(
      async () =>
        Object.values((await read())?.tabsByWorktree ?? {})
          .flat()
          .map((t) => t.id),
      { timeout: 30000 }
    )
    .toContain(tab.webTabId)
  const session = await read()
  if (
    !session ||
    !Object.values(session.tabsByWorktree)
      .flat()
      .some((t) => t.id === tab.webTabId)
  ) {
    throw new Error('配对会话中未找到原终端')
  }
  return {
    name,
    repoName,
    tree,
    owner,
    environmentId,
    session,
    order,
    marker,
    tab: tab.webTabId,
    localPort,
    remotePort
  }
}
type History = Awaited<ReturnType<typeof prepareHost>>

async function verifyHost(page: Page, item: History) {
  const { environmentId, repoName, tree, order, marker, tab, localPort, remotePort } = item
  await page.evaluate(async (id) => {
    const store = window.__store!
    store.getState().setRuntimeEnvironments(await window.api.runtimeEnvironments.list())
    if (
      !(await store.getState().refreshRuntimeEnvironmentStatus(id)) ||
      !(await store.getState().setActiveRuntimeEnvironmentPreference(id))
    ) {
      throw new Error('原配对无法连接')
    }
  }, environmentId)
  expect(await selectMain(page, repoName, environmentId)).toBe(tree)
  await expect.poll(() => labels(page, tree), { timeout: 30000 }).toEqual(order)
  await openPairedClientTab(page, tree, tab)
  await expect.poll(() => readPairedPaneContent(page, tab), { timeout: 30000 }).toContain(marker)
  await expect
    .poll(() => page.evaluate(() => window.api.runtimeEnvironments.portForwards!.list()), {
      timeout: 30000
    })
    .toContainEqual(
      expect.objectContaining({ connectionId: environmentId, localPort, remoteHost, remotePort })
    )
  await expect
    .poll(
      async () => {
        try {
          const response = await fetch(`http://127.0.0.1:${localPort}/`, {
            redirect: 'error',
            signal: AbortSignal.timeout(2500)
          })
          return response.ok ? await response.text() : null
        } catch {
          return null
        }
      },
      { timeout: 30000 }
    )
    .toBe(marker)
  return `${item.name}的${order.length}个标签顺序一致，${localPort} 经 ${remotePort} 返回 ${marker}。`
}

function verifyHistory(dir: string, kept: History[], gone?: History) {
  const root = readPersistedProfileState(dir).workspaceSessionsByHostId
  if (!root || typeof root !== 'object') {
    throw new Error('缺少持久会话分区')
  }
  for (const item of kept) {
    const record: unknown = Object.entries(root).find(([key]) => key === item.owner)?.[1]
    if (!record || typeof record !== 'object' || !('tabsByWorktree' in record)) {
      throw new Error('找不到原主机会话')
    }
    for (const [key, tabs] of Object.entries(item.session.tabsByWorktree)) {
      if (!tabs.some((t) => t.id === item.tab)) {
        continue
      }
      expect(record.tabsByWorktree).toMatchObject({ [key]: tabs.map(({ id }) => ({ id })) })
    }
  }
  if (gone) {
    expect(Object.hasOwn(root, gone.owner)).toBe(false)
  }
}

test.use({ trace: 'off' })
test(
  'M212-02 · 访客重启恢复两台配对主机的终端和转发，无旧档时只清理已移除的乙',
  {
    annotation: [
      ...pointNotes('M212', {
        'history/active': [prepare, both],
        'history/absent': [prepare, both, removed]
      }),
      { type: '环境', description: '本机三进程' },
      {
        type: '前提',
        description:
          'Windows 三套临时桌面配置，无旧共享档案，访客完全访问两台主机。两处临时项目用 Node 启动不同回环服务。'
      },
      {
        type: '场景',
        description:
          '乙丙各自保留终端和端口转发。访客重启一次，再在退出期间从本机配对清单移除乙，重启核对历史。'
      },
      {
        type: '范围',
        description:
          '用 Orca 停机夹具把访客读到的两份会话保存为历史分区，再单独核对磁盘、终端和转发。未验旧共享档案、云连接、设置页移除操作或物理双机。'
      }
    ]
  },
  async ({ pair: { host, guest }, projects }, info) => {
    await withLocalDesktop(info, async (peer) => {
      info.setTimeout(480000)
      const dir = guest.userDataDir
      const cleanup: (() => Promise<void>)[] = []
      const failures: unknown[] = []
      try {
        const a = await prepareHost(host, guest, projects.A, '主机乙', cleanup)
        const b = await prepareHost(peer, guest, projects.B, '主机丙', cleanup)
        expect(a.owner).not.toBe(b.owner)
        expect(a.tree).not.toBe(b.tree)
        expect(a.localPort).not.toBe(b.localPort)
        const rows = [a, b]
        const check = async (action: string, expected: string, kept: History[], gone?: History) => {
          const page = guest.page
          await verifyRuntimeListener(dir, guest.pid)
          const proof = await evidence(page, info)
          try {
            await proof.check(
              action,
              expected,
              page.locator('body'),
              async () => {
                expect(existsSync(join(dir, 'shared-bot-hosts.json'))).toBe(false)
                const ids = await page.evaluate(async () =>
                  (await window.api.runtimeEnvironments.list()).map((e) => e.id)
                )
                expect(ids.sort()).toEqual(kept.map((i) => i.environmentId).sort())
                const reports: string[] = []
                for (const item of kept) {
                  reports.push(await verifyHost(page, item))
                }
                if (action !== prepare) {
                  await page.evaluate(() => window.api.session.flush())
                  await expect(() => verifyHistory(dir, kept, gone)).toPass({ timeout: 30000 })
                  reports.push(gone ? '持久会话仅保留丙，乙已清理。' : '两份持久会话均保留。')
                }
                return reports.join('')
              },
              gone ? [absent] : [active, absent]
            )
          } finally {
            await proof.close()
          }
        }
        await check(prepare, '两份原终端标记不同，转发响应分别与终端一致。', rows)
        await guest.restart(async () => {
          // Pure clients freeze old session partitions. Seed only while stopped, from real paired sessions.
          mutateStoppedProfileState(dir, (state) => {
            const previous = state.workspaceSessionsByHostId ?? {}
            if (typeof previous !== 'object' || Array.isArray(previous)) {
              throw new Error('原主机会话分区格式不正确')
            }
            state.workspaceSessionsByHostId = {
              ...previous,
              [a.owner]: a.session,
              [b.owner]: b.session
            }
          })
          verifyHistory(dir, rows)
        })
        await check(both, '乙丙各自的原会话和标签顺序保留，原转发仍返回各自的标记。', rows)
        await guest.restart(async () => {
          // Settings removal eagerly deletes sessions. Remove only the catalog entry to isolate startup cleanup.
          expect(
            listEnvironments(dir)
              .map((e) => e.id)
              .sort()
          ).toEqual(rows.map((i) => i.environmentId).sort())
          expect(removeEnvironment(dir, a.environmentId).id).toBe(a.environmentId)
          verifyHistory(dir, rows)
        })
        await check(removed, '乙离开配对清单且历史分区消失，丙的会话、终端和转发保留。', [b], a)
      } catch (error) {
        failures.push(error)
      } finally {
        for (const release of cleanup.toReversed()) {
          await release().catch((error) => failures.push(error))
        }
      }
      if (failures.length) {
        throw new AggregateError(failures, '配对历史验证或回收失败，首项为原始错误')
      }
    })
  }
)
