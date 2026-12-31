import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { Page } from '@playwright/test'
import { toWebTerminalSurfaceTabId } from '../../../../src/shared/workspace-layout/terminal-surface-id'
import { callStartupExecRuntime } from '../../../e2e/app-fixtures/startup-exec-readiness-oracle'
import { closeStreamingTerminals } from '../../../e2e/app-fixtures/streaming-terminal-cleanup'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { nodeTerminalCommand } from '../../../e2e/terminal/input/terminal-node-command'
import { openPairedClientTab } from '../../../layout-owner-e2e/helpers/paired-host-terminal'
import { evidence } from '../../support/evidence'
import { withLocalDesktop } from '../../support/local-desktop'
import { git } from '../../support/version-projects'
import { checkMode, grants, withMembers, type Member } from '../../support/permission-pair'
import { pointNotes } from '../../support/point-notes'
import { hostName, test } from '../../support/read-only-pair'

const stages = ['初始只读', '只给甲完全访问后', '恢复甲只读后']
const actions = stages.map((stage) =>
  ['甲', '乙'].map((name) => `${stage}由${name}在原终端输入新标记并回车`)
)

const historyActions = stages.map((stage) =>
  ['甲', '乙'].map((name) => `${stage}由${name}查看会话历史来源主机`)
)

const taskActions = stages.map((stage) => `${stage}由甲在第 42 号任务的创建窗口选择执行主机`)
const createActions = stages.map((stage) =>
  ['甲', '乙'].map((name) => `${stage}由${name}打开创建工作区并核对执行主机`)
)
const reconnect = '甲以完全访问断开，主人在离线时降为只读，甲用原配对重连'
const againCreate = '甲重连后检查创建工作区的执行主机'
const againHistory = '甲重连后检查会话历史来源主机'
const reconnectId = 'M091/picker/reconnect'

async function checkTask(
  page: Page,
  proof: Awaited<ReturnType<typeof evidence>>,
  phase: number,
  allowed: boolean
) {
  const dialog = page.getByRole('dialog', { name: /创建工作树|Create worktree/i })
  const picker = dialog.locator('input[data-run-target-combobox-root]')
  const title = '核对项目清单'
  await proof.check(
    taskActions[phase],
    allowed
      ? '第 42 号任务可选共享主机，切换后仍是该任务。'
      : '本机项目和任务已选好，窗口不提供只读主机。',
    dialog,
    async () => {
      // Seed the task result where the worktree jump palette opens its composer.
      // No service lookup or workspace creation is part of this picker check.
      const initial = await page.evaluate((title) => {
        const state = window.__store!.getState()
        const repo = state.repos.find(
          (r) => r.displayName === 'project-A' && (r.executionHostId ?? 'local') === 'local'
        )
        const setup = state.projectHostSetups.find(
          (h) => h.hostId === 'local' && h.repoId === repo?.id
        )
        if (!repo || !setup) {
          throw new Error('找不到本机项目及其主机设置')
        }
        const issue = {
          id: 'issue-42',
          repoId: repo.id,
          type: 'issue' as const,
          number: 42,
          title,
          url: 'http://127.0.0.1:1/team/project-A/issues/42',
          state: 'open' as const,
          author: null,
          updatedAt: new Date().toISOString(),
          labels: []
        }
        state.openModal('new-workspace-composer', {
          initialRepoId: repo.id,
          initialGitHubWorkItem: issue,
          linkedWorkItem: {
            provider: 'github',
            type: issue.type,
            repoId: repo.id,
            number: issue.number,
            title,
            url: issue.url
          },
          prefilledName: `#42 ${title}`,
          taskSourceContext: {
            kind: 'task-source',
            provider: 'github',
            hostId: setup.hostId,
            repoId: repo.id,
            projectHostSetupId: setup.id,
            projectId: setup.projectId
          }
        })
        return { repoId: repo.id, url: issue.url }
      }, title)
      await expect(dialog).toContainText('project-A')
      const pill = dialog.locator('[data-workspace-source-pill]')
      await expect(pill).toContainText(title)
      if (allowed) {
        await picker.click()
        await page.getByRole('option').filter({ hasText: hostName }).click()
        await expect(picker).toHaveAccessibleDescription(new RegExp(hostName))
      } else {
        await expect(picker).toHaveCount(0)
        await expect(dialog).not.toContainText(hostName)
      }
      await expect(pill).toContainText(title)
      expect(await page.evaluate(() => window.__store!.getState().modalData)).toMatchObject({
        linkedWorkItem: { ...initial, number: 42, provider: 'github' }
      })
      return `第 42 号任务「${title}」仍在，${allowed ? `已选中${hostName}` : '只读主机未出现在可用目标中'}。`
    },
    ['M091/picker/task']
  )
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
}

async function checkCreate(
  page: Page,
  proof: Awaited<ReturnType<typeof evidence>>,
  action: string,
  allowed: boolean
) {
  const dialog = page.getByRole('dialog', { name: /创建工作树|Create worktree/i })
  const picker = dialog.locator('input[data-run-target-combobox-root]')
  const local = /本地 Windows|此计算机|本机|此电脑|Local Windows|This computer/i
  await proof.check(
    action,
    allowed ? '同一项目可以从本机切到原共享主机。' : '只有本机可创建，原只读主机不能选择。',
    dialog,
    async () => {
      await page
        .locator('[data-sidebar-header-actions]')
        .getByRole('button', { name: /^(新工作区|新建工作区|New workspace)$/i })
        .click()
      await expect(dialog).toBeVisible()
      await expect(dialog).toContainText('project-A')
      await expect(dialog.getByPlaceholder(/输入名称|Type a name/i)).toBeEnabled()
      if (!allowed) {
        await expect(picker).toHaveCount(0)
        await expect(dialog).not.toContainText(hostName)
        const localProjects = await page.evaluate(
          async () =>
            (await window.api.repos.list()).filter(
              (repo) =>
                repo.displayName === 'project-A' && (repo.executionHostId ?? 'local') === 'local'
            ).length
        )
        expect(localProjects).toBe(1)
        const name = dialog.getByPlaceholder(/输入名称|Type a name/i)
        const branch = `permission-check-${randomBytes(5).toString('hex')}`
        await name.fill(branch)
        const agent = dialog.locator('[data-agent-launch-picker-trigger]')
        const blank = /空白终端|Blank Terminal/i
        if (!blank.test(await agent.innerText())) {
          await agent.click()
          await page.getByRole('tab', { name: blank }).click()
        }
        await expect(agent).toContainText(blank)
        await expect(name).toHaveValue(branch)
        await expect(
          dialog.getByRole('button', { name: /^(创建工作树|Create worktree)$/i })
        ).toBeEnabled()
        await expect(picker).toHaveCount(0)
        await expect(dialog).not.toContainText(hostName)
        return '本机仅有一份同源项目，填写新工作树名称并选择空白终端后创建按钮可用，未出现只读目标。未提交创建。'
      }
      await picker.click()
      await page.getByRole('option').filter({ hasText: local }).click()
      await expect(picker).toHaveAccessibleDescription(local)
      await picker.click()
      await page.getByRole('option').filter({ hasText: hostName }).click()
      await expect(picker).toHaveAccessibleDescription(new RegExp(hostName))
      return `从本机切到原主机，当前执行目标为${hostName}`
    },
    [action === againCreate ? reconnectId : 'M091/picker/create']
  )
  if (!allowed) {
    await dialog.getByPlaceholder(/输入名称|Type a name/i).fill('')
  }
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
}

async function checkHistory(
  page: Page,
  proof: Awaited<ReturnType<typeof evidence>>,
  action: string,
  allowed: boolean
) {
  const options = page.getByRole('button', {
    name: /会话历史查看选项|Session History view options/i
  })
  const source = page.getByRole('button', { name: /^(会话历史主机：|Session History host:)/i })
  await proof.check(
    action,
    allowed
      ? '来源菜单可先切到本机，再切回原共享主机。'
      : '历史面板和查看选项可用，唯一的远端只读，不能切到该主机。',
    allowed ? source : options,
    async () => {
      await page.evaluate(() => {
        const state = window.__store!.getState()
        state.setRightSidebarOpen(true)
        state.setRightSidebarTab('vault')
      })
      await expect(options).toBeVisible()
      await expect(options).toBeEnabled()
      if (!allowed) {
        await expect(source).toHaveCount(0)
        return '会话历史面板可见，未提供切换远端来源的按钮。'
      }
      const local = /本地 Windows|此计算机|本机|此电脑|Local Windows|This computer/i
      await source.click()
      await page.getByRole('menuitemradio', { name: local }).click()
      await expect(source).toHaveAccessibleName(local)
      await source.click()
      await page.getByRole('menuitemradio', { name: hostName, exact: true }).click()
      await expect(source).toHaveAccessibleName(new RegExp(hostName))
      return `已从本机切回共享主机，${await source.getAttribute('aria-label')}。`
    },
    [action === againHistory ? reconnectId : 'M091/picker/history']
  )
  await page.evaluate(() => window.__store!.getState().setRightSidebarOpen(false))
  await expect(options).toBeHidden()
}

async function observe(page: Page, tab: string, token: string) {
  return page.evaluate(
    ({ tab, token }) => {
      const pane = window.__paneManagers?.get(tab)?.getActivePane()
      if (!pane || window.__store!.getState().activeTabId !== tab) {
        return null
      }
      const term = pane.terminal
      const buffer = term.buffer.active
      let tick = 0
      let clean = true
      for (let i = 0; i < term.rows; i++) {
        const line = buffer.getLine(buffer.viewportY + i)?.translateToString(true)
        if (line?.startsWith(`${token} `)) {
          tick = Number(line.slice(token.length + 1))
        } else if (line && !/^EVAL[a-f0-9]{10}$/.test(line)) {
          clean = false
        }
      }
      return {
        clean,
        tick,
        pty: pane.container.dataset.ptyId,
        focused: document.activeElement === pane.container.querySelector('.xterm-helper-textarea')
      }
    },
    { tab, token }
  )
}

async function watch(page: Page, member: Member, tab: string, token: string) {
  await openPairedClientTab(page, member.tree, tab)
  const read = () => observe(page, tab, token)
  await expect.poll(async () => (await read())?.tick, { timeout: 30000 }).toBeGreaterThan(0)
  const pty = (await read())?.pty
  expect(pty).toBeTruthy()
  const tracker = await page.evaluateHandle(async (id) => {
    const api = window.api.runtimeEnvironments
    const start = (await api.getStatusSnapshots()).find((s) => s.environmentId === id)
    if (start?.transport !== 'ready') {
      throw new Error('成员未就绪')
    }
    const state = {
      changed: false,
      stop: api.onStatusChanged((s) => {
        if (
          s.environmentId === id &&
          (s.retired || s.transport !== 'ready' || s.pairingRevision !== start.pairingRevision)
        ) {
          state.changed = true
        }
      })
    }
    return state
  }, member.target.environmentId)
  return {
    page,
    tracker,
    read: async () => {
      expect(await tracker.evaluate((state) => state.changed)).toBe(false)
      const current = await read()
      expect(current?.pty).toBe(pty)
      expect(current?.tick).toBeGreaterThan(0)
      return current!
    }
  }
}

test.use({ trace: 'off' })
test(
  'M091-06 · 仅甲获权时能在原终端输入和选择远端历史，收权后两人均受限',
  {
    annotation: [
      ...pointNotes('M091', {
        'live/grant': actions[1],
        'live/restore': actions[2],
        'picker/history': historyActions.flat(),
        'picker/create': createActions.flat(),
        'picker/task': taskActions,
        'picker/reconnect': [reconnect, againCreate, againHistory]
      }),
      { type: '环境', description: '本机三进程' },
      {
        type: '前提',
        description:
          '已获准临时开放完全访问的 Windows 隔离主机与两个不同测试成员通过同一回环链接配对，各打开只记录测试标记并持续输出序号的独立终端。'
      },
      {
        type: '场景',
        description:
          '主人从共享此电脑在线调整甲的权限，甲乙保持原连接，逐次对照主机两份记录、终端输入、创建和历史来源，再让甲离线降权并重连。'
      },
      {
        type: '范围',
        description:
          '从离线议题数据打开任务创建窗口，不验任务搜索和提交。仅有一个远端，以本机为对照，未测第二台远端、全部主机检索和历史内容。终端只查完整测试行，不判断零散字节、真实群身份、物理双机和改权审计。'
      }
    ]
  },
  async ({ pair, projects }, info) => {
    await withLocalDesktop(info, async (peer) => {
      info.setTimeout(420000)
      const origin = 'http://127.0.0.1:1/team/project-A.git'
      git(projects.A, 'remote', 'add', 'origin', origin)
      for (const [index, desktop] of [pair.guest, peer].entries()) {
        const local = join(projects.B, `client-${index}`, 'project-A')
        git(projects.B, 'clone', '--no-hardlinks', projects.A, local)
        git(local, 'remote', 'set-url', 'origin', origin)
        await desktop.page.evaluate(async (path) => {
          const added = await window.api.repos.add({ path })
          if ('error' in added || added.repo.displayName !== 'project-A') {
            throw new Error('无法登记同源本机项目')
          }
          await window
            .__store!.getState()
            .fetchRepos({ runtimeEnvironmentId: null, throwOnError: true })
        }, local)
      }
      await withMembers(
        pair,
        projects.A,
        async ({ first, second, list }) => {
          if (!second) {
            throw new Error('缺少第二位测试成员')
          }
          const host = pair.host.page
          const row = list.getByLabel(first.name, { exact: true })
          const probes: {
            terminal: string
            tab: string
            token: string
            log: string
            expected: string[]
          }[] = []
          const clients: Awaited<ReturnType<typeof watch>>[] = []
          const errors: unknown[] = []
          const verifyLogs = () => {
            for (const probe of probes) {
              const lines = readFileSync(probe.log, 'utf8').split(/\r?\n/)
              expect(lines[0]).toBe(probe.token)
              expect(lines.filter((line) => line.startsWith('EVAL')).slice(1)).toEqual(
                probe.expected
              )
            }
          }
          try {
            for (const suffix of ['X', 'Y']) {
              const token = `EVAL${suffix}${Date.now()}`
              const log = join(projects.B, `${token}.log`)
              const command = nodeTerminalCommand([
                resolve('.claude/skills/orca-sync-eval/probe.mjs'),
                token,
                log
              ])
              const { tab } = await callStartupExecRuntime<{
                tab: { parentTabId: string; terminal: string }
              }>(host, 'session.tabs.createTerminal', {
                worktree: `id:${first.tree}`,
                command,
                startupCommandDelivery: 'shell-ready',
                activate: false,
                select: false,
                navigation: 'caller'
              })
              expect(tab.terminal).toBeTruthy()
              probes.push({
                terminal: tab.terminal,
                tab: toWebTerminalSurfaceTabId(tab.parentTabId),
                token,
                log,
                expected: []
              })
            }
            expect(probes[0].terminal).not.toBe(probes[1].terminal)
            for (const [i, member] of [first, second].entries()) {
              const page = i === 0 ? pair.guest.page : peer.page
              clients.push(await watch(page, member, probes[i].tab, probes[i].token))
            }
            for (const phase of [0, 1, 2]) {
              const full = phase === 1
              if (phase) {
                await row
                  .getByText(full ? /^(完全访问|Full access)$/i : /^(只读|Read-only)$/i)
                  .click()
              }
              await checkMode(pair, first, full ? 'full' : 'team-read')
              await checkMode({ host: pair.host, guest: peer }, second, 'team-read')
              for (const [i, client] of clients.entries()) {
                const allowed = full && i === 0
                const surface = client.page.locator('.xterm:visible')
                const proof = await evidence(client.page, info)
                try {
                  await proof.check(
                    actions[phase][i],
                    allowed
                      ? '原终端持续输出，只有甲的主机记录新增一整行标记。'
                      : '原终端持续输出，主机两份记录均未收到新的完整标记。',
                    surface,
                    async () => {
                      await surface.click()
                      const before = await client.read()
                      expect(before.focused).toBe(true)
                      await expect
                        .poll(async () => (await client.read()).tick)
                        .toBeGreaterThan(before.tick)
                      expect((await client.read()).focused).toBe(true)
                      const marker = `EVAL${randomBytes(5).toString('hex')}`
                      await client.page.keyboard.type(marker)
                      await client.page.keyboard.press('Enter')
                      const submitted = await client.read()
                      if (allowed) {
                        probes[i].expected.push(marker)
                      }
                      await expect
                        .poll(async () => (await client.read()).tick)
                        .toBeGreaterThanOrEqual(submitted.tick + 3)
                      await expect
                        .poll(async () => (await client.read()).clean, { timeout: 45000 })
                        .toBe(true)
                      const after = await client.read()
                      const lines = readFileSync(probes[i].log, 'utf8').split(/\r?\n/)
                      expect(lines).toContain(`tick ${after.tick}`)
                      verifyLogs()
                      return `原终端序号从${before.tick}到${after.tick}，主机累计收到甲${probes[0].expected.length}行、乙0行，逐行一致。`
                    },
                    phase ? [full ? 'M091/live/grant' : 'M091/live/restore'] : []
                  )
                  await checkHistory(client.page, proof, historyActions[phase][i], allowed)
                  await checkCreate(client.page, proof, createActions[phase][i], allowed)
                  if (i === 0) {
                    await checkTask(client.page, proof, phase, allowed)
                  }
                } finally {
                  await proof.close()
                }
              }
            }
            for (const client of clients) {
              const last = await client.read()
              await expect.poll(async () => (await client.read()).tick).toBeGreaterThan(last.tick)
            }
            verifyLogs()
            const page = pair.guest.page
            const proof = await evidence(page, info)
            try {
              await proof.check(
                reconnect,
                '原设备离线后降权，重连时主机和访客均确认只读。',
                page.locator('body'),
                async () => {
                  await row.getByText(/^(完全访问|Full access)$/i).click()
                  await checkMode(pair, first, 'full')
                  const id = first.target.environmentId
                  await page.evaluate(
                    (selector) => window.api.runtimeEnvironments.disconnect({ selector }),
                    id
                  )
                  const offline = async () => {
                    const saved = (await grants(host)).find(
                      (g) =>
                        g.deviceId === first.target.deviceId &&
                        g.teamBinding?.memberId === first.memberId
                    )
                    return saved && !saved.connected ? saved.accessMode : null
                  }
                  await expect.poll(offline, { timeout: 20000 }).toBe('full')
                  await list
                    .getByRole('button', { name: /^(刷新共享访问|Refresh shared access)$/ })
                    .click()
                  await row.getByText(/^(只读|Read-only)$/i).click()
                  await expect.poll(offline).toBe('team-read')
                  expect(
                    await page.evaluate(
                      async (selector) =>
                        (await window.api.runtimeEnvironments.connect({ selector })).ok,
                      id
                    )
                  ).toBe(true)
                  await checkMode(pair, first, 'team-read')
                  return '甲的同一设备离线时由完全访问转为只读，重连后两端核对一致。'
                },
                [reconnectId]
              )
              await checkCreate(page, proof, againCreate, false)
              await checkHistory(page, proof, againHistory, false)
            } finally {
              await proof.close()
            }
          } catch (error) {
            errors.push(error)
          } finally {
            for (const client of clients) {
              await client.tracker
                .evaluate((state) => state.stop())
                .catch((error) => errors.push(error))
            }
            await closeStreamingTerminals(
              probes.map((probe) => probe.terminal),
              (method, terminal) => callStartupExecRuntime(host, method, { terminal })
            ).catch((error) => errors.push(error))
          }
          if (errors.length) {
            throw new AggregateError(errors, '原终端权限验证或探针回收失败，首项为原始错误')
          }
        },
        peer
      )
    })
  }
)
