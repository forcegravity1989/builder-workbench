import path from 'node:path'
import type { ElectronApplication, Page } from '@playwright/test'
import { ALL_TUI_AGENTS } from '../../../../src/shared/agent-launch/catalog/tui-agent-display-names'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import {
  configureGoldenStubAgent,
  getGoldenStubAgentLaunchEnv,
  GOLDEN_STUB_READY_MARKER
} from '../../../e2e/app-fixtures/golden-stub-agent'
import { waitForTerminalOutput } from '../../../e2e/terminal/layout/terminal-pane-operations'
import { pointNotes } from '../../support/point-notes'
import { evidence, test } from '../../support/evidence'

test.use({ seedTestRepo: false, launchEnv: getGoldenStubAgentLaunchEnv() })

async function addProject(page: Page, app: ElectronApplication, repo: string) {
  await page.evaluate(() => {
    const state = window.__store!.getState()
    state.markContextualToursSeen(['workbench-wall', 'workbench-workspace', 'workbench-versions'])
    state.dismissContextualTour('workbench-workspace')
  })
  await app.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder], bookmarks: [] })
  }, repo)
  const wall = page.getByRole('button', { name: '项目墙', exact: true })
  await wall.click()
  await page.locator('.empty-center').getByRole('button', { name: '添加项目' }).click()
  const dialog = page.getByRole('dialog', { name: /^(Add a project|添加项目)$/ })
  await dialog.getByRole('button', { name: /Browse folder|浏览文件夹/ }).click()
  const project = page
    .locator('[data-workbench-project-id]')
    .getByRole('button', { name: path.basename(repo), exact: true })
  await expect(project).toBeVisible({ timeout: 30_000 })
  await expect(dialog).toBeHidden()
  const main = () =>
    page.evaluate(
      () =>
        Object.values(window.__store!.getState().worktreesByRepo)
          .flat()
          .find((tree) => tree.isMainWorktree)?.id
    )
  await expect.poll(main).toBeTruthy()
  const id = (await main())!
  const active = () => page.evaluate(() => window.__store!.getState().activeWorktreeId)
  expect(await active()).toBeNull()
  const sessions = () =>
    page.evaluate((id) => {
      const state = window.__store!.getState()
      return (state.unifiedTabsByWorktree[id] ?? []).map((tab) => ({
        id: tab.id,
        mode: tab.contentType,
        agent: state.tabsByWorktree[id]?.find((item) => item.id === tab.entityId)?.launchAgent,
        ptys: state.ptyIdsByTabId[tab.entityId] ?? []
      }))
    }, id)
  expect(await sessions()).toEqual([])
  return {
    wall,
    sessions,
    async open() {
      await project.click()
      await expect(project).toBeHidden()
      await expect.poll(active).toBe(id)
    }
  }
}

const cases = [
  [
    '01',
    'cli',
    '指定命令行智能体，再次进入保留会话',
    '默认智能体为 Codex，终端模式使用本地测试命令。'
  ],
  ['02', 'unavailable', '没有可用智能体时显示会话选择器', '选择自动，禁用全部智能体。'],
  ['03', 'blank', '明确选择空白终端时打开普通终端', '用户选择空白终端，系统中仍有可用智能体。'],
  [
    '04',
    'auto',
    '自动选择唯一已启用的命令行智能体',
    '选择自动，只有 Codex 可用，终端模式使用本地测试命令。'
  ],
  [
    '05',
    'chat',
    '按聊天偏好打开 Codex 输入框，关闭后再次进入保持空白',
    '默认智能体为 Codex，启用聊天模式。'
  ]
] as const

const behavior = 'M484894548690247553723940995644'
for (const [number, kind, title, setup] of cases) {
  const first = kind === 'cli' || kind === 'chat' ? `${kind}/first` : kind
  const steps: Record<string, string> = { [first]: '首次进入主工作区' }
  if (kind === 'cli') {
    steps['cli/reopen'] = '返回项目墙并再次进入'
  }
  if (kind === 'chat') {
    steps['chat/closed'] = '关闭聊天后返回项目墙并再次进入'
  }
  test(
    `${behavior}-${number} · 首次进入主工作区，${title}`,
    {
      annotation: [
        ...pointNotes(behavior, steps),
        { type: '场景', description: `从项目墙添加本地仓库，打开主工作区，${title}。` },
        {
          type: '环境',
          description: kind === 'chat' || kind === 'unavailable' ? '本机工作树' : '本机终端'
        },
        { type: '前提', description: setup },
        { type: '范围', description: '检查首次进入的界面与会话记录，不发送模型消息。' }
      ]
    },
    async ({ workbenchPage: page, electronApp, seededRepoPath }, info) => {
      await configureGoldenStubAgent(page)
      await page.evaluate(
        ({ kind, agents }) =>
          window.__store!.getState().updateSettings({
            defaultTuiAgent:
              kind === 'cli' || kind === 'chat' ? 'codex' : kind === 'blank' ? 'blank' : null,
            disabledTuiAgents:
              kind === 'unavailable'
                ? agents
                : kind === 'auto'
                  ? agents.filter((a) => a !== 'codex')
                  : [],
            agentDefaultSurface: kind === 'chat' ? 'chat' : 'terminal',
            nativeChatProviders: kind === 'chat' ? { codex: true } : {}
          }),
        { kind, agents: [...ALL_TUI_AGENTS] }
      )
      const project = await addProject(page, electronApp, seededRepoPath)
      const proof = await evidence(page, info)
      const term = page.locator('.xterm:visible').first()
      try {
        if (kind === 'unavailable') {
          const picker = page.locator('.split-pane-landing')
          await proof.check(
            '首次进入主工作区',
            '显示会话选择器，可手动打开终端，没有自动创建终端。',
            picker,
            async () => {
              await project.open()
              await expect(picker.getByRole('option', { name: /终端|Terminal/ })).toBeVisible()
              expect(await project.sessions()).toEqual([])
              return '可见终端选项，会话数量为零。'
            },
            [`${behavior}/${first}`]
          )
          return
        }
        if (kind === 'chat') {
          const editor = page.locator('.tiptap[contenteditable=true]:visible')
          const close = page.getByRole('button', { name: /^(关闭选项卡|Close tab) Codex Chat$/ })
          await proof.check(
            '首次进入主工作区',
            '只有一个 Codex 聊天会话，可以输入消息。',
            editor,
            async () => {
              await project.open()
              await expect(editor).toBeEditable()
              await expect(close).toBeVisible()
              expect(await project.sessions()).toMatchObject([{ mode: 'agent-session' }])
              return 'Codex 聊天输入框可编辑，未发送消息。'
            },
            [`${behavior}/${first}`]
          )
          await proof.check(
            '关闭聊天后返回项目墙并再次进入',
            '空主工作区没有自动补开智能体或普通终端。',
            page.locator('.split-pane-landing'),
            async () => {
              await close.click()
              await expect.poll(project.sessions).toEqual([])
              await project.wall.click()
              await project.open()
              await expect(page.locator('.split-pane-landing')).toBeVisible()
              await expect(editor).toBeHidden()
              await expect(term).toBeHidden()
              expect(await project.sessions()).toEqual([])
              return '再次进入时没有会话。'
            },
            [`${behavior}/chat/closed`]
          )
          return
        }
        if (kind === 'blank') {
          await proof.check(
            '首次进入主工作区',
            '只有一个普通终端，未启动智能体。',
            term,
            async () => {
              await project.open()
              await expect(term).toBeVisible()
              await expect
                .poll(project.sessions)
                .toMatchObject([{ agent: undefined, mode: 'terminal', ptys: [expect.any(String)] }])
              return '普通终端已连接，没有关联智能体。'
            },
            [`${behavior}/${first}`]
          )
          return
        }
        await proof.check(
          '首次进入主工作区',
          '只有一个终端，输出测试智能体就绪标记。',
          term,
          async () => {
            await project.open()
            await waitForTerminalOutput(page, GOLDEN_STUB_READY_MARKER, 20_000)
            expect(await project.sessions()).toMatchObject([
              { agent: 'codex', mode: 'terminal', ptys: [expect.any(String)] }
            ])
            return '已在唯一终端读到测试智能体就绪标记。'
          },
          [`${behavior}/${first}`]
        )
        if (kind !== 'cli') {
          return
        }
        const original = await project.sessions()
        await proof.check(
          '返回项目墙并再次进入',
          '终端会话标识未变，没有新增终端。',
          term,
          async () => {
            await project.wall.click()
            await project.open()
            await waitForTerminalOutput(page, GOLDEN_STUB_READY_MARKER)
            expect(await project.sessions()).toEqual(original)
            return '终端会话仍为原来的一个，智能体输出保留。'
          },
          [`${behavior}/cli/reopen`]
        )
      } finally {
        await proof.close()
      }
    }
  )
}
