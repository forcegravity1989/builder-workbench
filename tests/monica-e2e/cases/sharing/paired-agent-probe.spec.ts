import { toRuntimeExecutionHostId } from '../../../../src/shared/execution-host/execution-host'
import type { Page } from '@playwright/test'
import { folderWorkspaceKey } from '../../../../src/shared/workspace/identity/workspace-scope'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { fullDesktopPair } from '../../support/full-desktop-pair'
import { evidence } from '../../support/evidence'
import { pointNotes } from '../../support/point-notes'
import { test } from '../../support/read-only-pair'
import { handleStatusNotice } from '../../support/status-notice'

const list = '访客查询配对工作区的智能体，和主人在本机查询的清单对照'
const models = '访客查询该工作区的 Codex 模型，主人在本机核对停用原因'

function probe(page: Page, worktreeId: string, worktreeHostId: string) {
  // A direct runtimeEnvironments.call would skip local host discovery and forwarding.
  const call = (method: string) =>
    page.evaluate(
      ({ method, worktreeId, worktreeHostId }) =>
        window.api.runtime.call({
          method,
          params: {
            worktreeId,
            worktreeHostId,
            ...(method === 'preflight.agentModels' ? { agent: 'codex' } : {})
          }
        }),
      { method, worktreeId, worktreeHostId }
    )
  return {
    agents: async () => {
      const reply = await call('preflight.installedAgents')
      if (!reply.ok) {
        throw new Error(`智能体查询失败，${reply.error.code}`)
      }
      const { agents, settings } = reply.result as {
        agents: string[]
        settings: { disabledTuiAgents?: string[] }
      }
      return { agents: agents.sort(), disabled: (settings.disabledTuiAgents ?? []).sort() }
    },
    refusal: async () => {
      const reply = await call('preflight.agentModels')
      if (reply.ok) {
        throw new Error('主机已停用 Codex，却仍返回模型结果')
      }
      return { code: reply.error.code, message: reply.error.message }
    }
  }
}

test.use({ trace: 'off' })
test(
  'M209-01 · 访客查询配对工作区，读到主机的智能体清单和 Codex 停用原因',
  {
    annotation: [
      ...pointNotes('M209', { 'probe/agents': list, 'probe/disabled': models }),
      { type: '环境', description: '本机双进程' },
      {
        type: '场景',
        description: '访客按工作区查询，主人直查同一工作区。两端使用不同智能体配置。'
      },
      {
        type: '前提',
        description:
          'Windows 回环完全访问配对。主人用 Node 模拟 Aider 可执行文件并停用 Codex。访客重启前预置归属配对主机的项目组及文件夹记录。'
      },
      {
        type: '范围',
        description:
          '核对命令行所用的运行时查询和转发。截图仅显示主机工作区。未验命令行输出、镜像生成、可用模型列表、真实智能体、云连接状态或物理双机。'
      }
    ]
  },
  async ({ pair, projects }, info) => {
    const host = pair.host.page
    await handleStatusNotice(host)
    const { group, folder } = await host.evaluate(async (folderPath) => {
      const store = window.__store!
      await store.getState().updateSettingsOrThrow({
        agentCmdOverrides: { aider: 'node' },
        disabledTuiAgents: ['codex']
      })
      const group = await window.api.projectGroups.create({
        name: '能力对照组',
        parentPath: folderPath,
        createdFrom: 'folder-scan'
      })
      if (!group) {
        throw new Error('无法建立主机项目组')
      }
      await store.getState().fetchProjectGroups({ runtimeEnvironmentId: null, throwOnError: true })
      const result = await store
        .getState()
        .createFolderWorkspace(
          { name: '主机能力查询', projectGroupId: group.id, folderPath },
          { runtimeEnvironmentId: null }
        )
      if (!result) {
        throw new Error('无法建立主机文件夹工作区')
      }
      store.getState().setGroupBy('repo')
      store.getState().setVisibleWorkspaceHostIds(['local'])
      return { group, folder: result.folderWorkspace }
    }, projects.A)
    const key = folderWorkspaceKey(folder.id)
    const target = host.locator(
      `[data-worktree-sidebar-container] [role=option][data-worktree-id="${key}"]`
    )
    await expect(target).toBeVisible()
    const pairing = await fullDesktopPair(pair, '智能体查询主机')
    try {
      const environment = await pairing.connect(false)
      const owner = toRuntimeExecutionHostId(environment)
      const { mutateStoppedProfileState } =
        await import('../../../e2e/desktop/electron-fixtures/persisted-profile-state')
      const guest = await pair.guest.restart(async () => {
        mutateStoppedProfileState(pair.guest.userDataDir, (state) => {
          // Folder host pins are transient. The project group carries durable ownership.
          state.projectGroups ??= []
          state.folderWorkspaces ??= []
          if (!Array.isArray(state.projectGroups) || !Array.isArray(state.folderWorkspaces)) {
            throw new Error('未找到配对访客的项目组或工作区清单')
          }
          state.projectGroups.push({ ...group, executionHostId: owner })
          state.folderWorkspaces.push({
            id: folder.id,
            name: folder.name,
            projectGroupId: group.id,
            folderPath: projects.A
          })
        })
      })
      expect(await pairing.connect(true)).toBe(environment)
      const direct = probe(host, key, 'local')
      const routed = probe(guest, key, owner)
      const proof = await evidence(host, info)
      try {
        await proof.check(
          list,
          '主机检测到 Aider，访客自身清单不同，指定配对工作区后清单与主机一致。',
          target,
          async () => {
            const local = await guest.evaluate(() =>
              window.api.runtime.call({ method: 'preflight.installedAgents', params: {} })
            )
            if (!local.ok) {
              throw new Error('无法取得访客本机对照')
            }
            const control = local.result as {
              agents: string[]
              settings: { disabledTuiAgents?: string[] }
            }
            expect(control.agents).not.toContain('aider')
            expect(control.settings.disabledTuiAgents ?? []).not.toContain('codex')
            const expected = await direct.agents()
            expect(expected.agents).toContain('aider')
            expect(expected.disabled).toContain('codex')
            const actual = await routed.agents()
            expect(actual).toEqual(expected)
            return `配对查询和主机直查均检测到 ${actual.agents.length} 个智能体，含 Aider。访客本机未检测到 Aider。`
          },
          ['M209/probe/agents']
        )
        await proof.check(
          models,
          '两次查询都明确提示主机已停用 Codex。',
          target,
          async () => {
            const expected = await direct.refusal()
            expect(expected).toMatchObject({
              code: 'agent_unconfigured',
              message: expect.stringMatching(/codex.*disabled/i)
            })
            const actual = await routed.refusal()
            expect(actual).toEqual(expected)
            return '主机直查和访客配对查询均返回 Codex 已停用，错误类型及原因一致。'
          },
          ['M209/probe/disabled']
        )
      } finally {
        await proof.close()
      }
    } finally {
      await pairing.revoke()
    }
  }
)
