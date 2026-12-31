import { execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import path from 'node:path'
import { z } from 'zod'
import { structuredAgentSessionCreateParams } from '../../../../src/shared/agent-session/lifecycle/operations/structured-agent-session-create'
import { createStructuredAgentSessionOperationId } from '../../../../src/shared/agent-session/lifecycle/operations/structured-agent-session-mutation'
import { structuredAgentSessionMessageSendMutation } from '../../../../src/shared/agent-session/requests/structured-agent-session-send-mutation'
import { expect } from '../../../e2e/app-fixtures/workbench-app'
import { evidence } from '../../support/evidence'
import { requireOfflineVm } from '../../support/offline-windows-vm'
import { pointNotes } from '../../support/point-notes'
import { projectTest } from '../../support/project-links'
import { handleStatusNotice } from '../../support/status-notice'
import { model, openGateway } from './claude-local-gateway'

const first = '在 Claude 原生聊天发送第一条消息，等待答复并记录网关请求'
const next = '在同一聊天沿用原模型追问，核对回复和新增请求'
const ids = ['M234/send/chat']
function approvedCli() {
  const input = process.env.MONICA_E2E_CLAUDE_EXE
  const sha = process.env.MONICA_E2E_CLAUDE_SHA256
  if (
    !input ||
    !sha ||
    !/^[a-z]:\\[a-z0-9_. \\-]+\\claude\.exe$/i.test(input) ||
    !/^[a-f0-9]{64}$/.test(sha)
  ) {
    throw new Error('需提供专机上的原生 Claude 程序和可信散列')
  }
  const exe = realpathSync.native(input)
  expect(exe.toLowerCase()).toBe(input.toLowerCase())
  expect(createHash('sha256').update(readFileSync(exe)).digest('hex')).toBe(sha)
  return exe
}
function cliProcesses() {
  const powershell = path.join(
    process.env.SystemRoot!,
    'System32',
    'WindowsPowerShell',
    'v1.0',
    'powershell.exe'
  )
  const value = execFileSync(
    powershell,
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      "$ErrorActionPreference='Stop'; ConvertTo-Json -Compress -InputObject @(Get-CimInstance Win32_Process -Filter \"Name='claude.exe'\" | Select-Object ProcessId, ExecutablePath)"
    ],
    { windowsHide: true, timeout: 15000, encoding: 'utf8' }
  )
  return z
    .array(z.object({ ProcessId: z.number(), ExecutablePath: z.string() }))
    .parse(JSON.parse(value))
}
const test = projectTest.extend<{ gateway: Awaited<ReturnType<typeof openGateway>> }>({
  workbenchAppExtraEnv: {
    WORKBENCH_SHELL: '1',
    VITE_WORKBENCH_SHELL: '1',
    ORCA_PRODUCT_NAME: 'Workbench'
  },
  registerPostElectronShutdownCleanup: async ({ registerPostElectronShutdownCleanup }, provide) => {
    requireOfflineVm('M234-02')
    if (
      Object.entries(process.env).some(
        ([k, v]) =>
          v &&
          /^(ANTHROPIC_|CLAUDE_|NODE_OPTIONS|GIT_CONFIG_|SSH_AUTH_SOCK|ORCA_CLI_COMMAND|HTTPS?_PROXY|ALL_PROXY)/i.test(
            k
          )
      )
    ) {
      throw new Error('仅限未注入账号、代理、工具或配置的隔离终端')
    }
    approvedCli()
    expect(cliProcesses()).toHaveLength(0)
    registerPostElectronShutdownCleanup(async () => {
      await expect.poll(() => cliProcesses().length, { timeout: 20000 }).toBe(0)
    })
    await provide(registerPostElectronShutdownCleanup)
  },
  gateway: async ({ registerPostElectronShutdownCleanup }, provide) => {
    void registerPostElectronShutdownCleanup
    const gateway = await openGateway()
    try {
      await provide(gateway)
    } finally {
      await gateway.close()
    }
  },
  launchEnv: async ({ gateway }, provide) => {
    const exe = approvedCli()
    const key = Object.keys(process.env).find((k) => k.toLowerCase() === 'path') ?? 'PATH'
    // Probe only the local system drive, never UNC paths or mapped network drives.
    const drive = path.parse(process.env.SystemRoot!).root.toLowerCase()
    const clean = (process.env[key] ?? '')
      .split(';')
      .filter(
        (d) =>
          path.parse(d).root.toLowerCase() === drive &&
          !d.includes('%') &&
          !['', '.cmd', '.exe', '.bat', '.ps1', '.com'].some((s) =>
            existsSync(path.join(d, `claude${s}`))
          )
      )
    await provide({
      [key]: [path.dirname(exe), ...clean].join(';'),
      ANTHROPIC_BASE_URL: gateway.url,
      ANTHROPIC_AUTH_TOKEN: 'offline-fixture-only',
      DISABLE_AUTOUPDATER: '1',
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
      NO_PROXY: 'localhost,127.0.0.1'
    })
  }
})

const historyPage = z.object({
  sessionId: z.string(),
  fence: z.number(),
  working: z.boolean().optional(),
  latestTurn: z
    .object({ turn: z.object({ state: z.string(), turnId: z.string().min(1) }) })
    .nullish(),
  items: z.array(
    z.object({
      body: z.object({ role: z.string().optional(), blocks: z.array(z.unknown()).optional() })
    })
  )
})

test(
  'M234-02 · 在 Claude 聊天沿用模型追问，收到第二次答复且没有新增单令牌校验',
  {
    annotation: [
      ...pointNotes('M234', { 'send/chat': [first, next] }),
      { type: '环境', description: '离线命令行专机' },
      { type: '场景', description: '在原生聊天完成一次问答，再用同一模型发送新问题。' },
      {
        type: '前提',
        description: '断网 Windows 虚拟机、专用非管理员用户、同版桌面构建和已核验的 Claude CLI。'
      },
      {
        type: '范围',
        description:
          '通过桌面会话接口创建和发送，核对原生聊天界面、历史和回环网关。答复由测试网关合成，未验输入框、执行会话、企业网关和真实模型。'
      }
    ]
  },
  async ({ workbenchPage: page, electronApp, gateway, projects }, info) => {
    await handleStatusNotice(page)
    const exe = approvedCli()
    const profile = await electronApp.evaluate(({ app }) => ({
      home: app.getPath('home'),
      data: app.getPath('userData')
    }))
    expect(path.basename(profile.data)).toMatch(/^workbench-e2e-userdata-/)
    expect(realpathSync.native(profile.home)).toBe(
      realpathSync.native(path.join(profile.data, 'home'))
    )
    const { tree, cwd } = await page.evaluate(
      async ({ exe, url }) => {
        const state = window.__store!.getState()
        await state.updateSettingsOrThrow({
          nativeChatProviders: { claude: true, codex: true },
          disabledTuiAgents: [],
          defaultTuiAgent: 'claude',
          claudeCodeThemeSyncOffer: 'settled',
          agentCmdOverrides: { claude: `"${exe}"` },
          agentDefaultEnv: {
            claude: {
              ANTHROPIC_BASE_URL: url,
              ANTHROPIC_AUTH_TOKEN: 'offline-fixture-only',
              DISABLE_AUTOUPDATER: '1',
              CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1'
            }
          }
        })
        const tree = state.activeWorktreeId!
        return {
          tree,
          cwd: state.worktreesByRepo[state.activeRepoId!]!.find((w) => w.id === tree)!.path
        }
      },
      { exe, url: gateway.url }
    )
    expect(realpathSync.native(cwd)).toBe(realpathSync.native(projects.A))
    const sessionId = `claude_${randomUUID().replaceAll('-', '_')}`
    const params = structuredAgentSessionCreateParams({
      sessionId,
      worktree: `id:${tree}`,
      agent: 'claude',
      options: { model },
      randomUuid: randomUUID
    })
    expect(
      await page.evaluate(
        (params) => window.api.runtime.call({ method: 'agentSession.create', params }),
        params
      )
    ).toMatchObject({ ok: true, result: { ok: true } })
    const tab = () =>
      page.evaluate(
        ({ tree, sessionId }) =>
          window
            .__store!.getState()
            .unifiedTabsByWorktree[tree]?.find(
              (t) => t.contentType === 'agent-session' && t.entityId === sessionId
            )?.id,
        { tree, sessionId }
      )
    await expect.poll(tab, { timeout: 30000 }).toBeTruthy()
    await page.evaluate(
      ({ tree, id }) => window.__store!.getState().activateTab(id!, { worktreeId: tree }),
      { tree, id: await tab() }
    )
    const chat = page.locator('[data-native-chat-root="true"]:visible')
    await expect(chat).toHaveCount(1)
    const read = async () => {
      const result = await page.evaluate(
        (sessionId) =>
          window.api.runtime.call({
            method: 'agentSession.history',
            params: { sessionId, direction: 'tail', limit: 60 }
          }),
        sessionId
      )
      return z
        .object({
          ok: z.literal(true),
          result: z.object({ ok: z.literal(true), page: historyPage })
        })
        .parse(result).result.page
    }
    const proof = await evidence(page, info)
    let baseline = 0
    let turnId = ''
    let pid = 0
    try {
      for (const [i, { prompt, answer }] of gateway.turns.entries()) {
        const target = chat.getByText(answer, { exact: true })
        await proof.check(
          i ? next : first,
          i
            ? '新问题沿用同一模型和前文，原聊天出现第二次回复，没有新增单令牌请求。'
            : '首轮问题由指定模型处理，原聊天显示测试网关独立返回的答案。',
          target,
          async () => {
            requireOfflineVm('M234-02')
            const before = await read()
            expect(before.sessionId).toBe(sessionId)
            const mutation = structuredAgentSessionMessageSendMutation({
              sessionId,
              clientOperationId: createStructuredAgentSessionOperationId(randomUUID),
              expectedRuntimeFence: before.fence,
              options: { model },
              optionsAgent: 'claude',
              body: { kind: 'message', role: 'user', blocks: [{ type: 'text', text: prompt }] }
            })
            expect(
              await page.evaluate(
                (params) => window.api.runtime.call({ method: 'agentSession.send', params }),
                mutation
              )
            ).toMatchObject({ ok: true, result: { ok: true } })
            await expect(target).toBeVisible({ timeout: 60000 })
            await expect
              .poll(
                async () => {
                  const state = await read()
                  const turn = state.latestTurn?.turn
                  return !state.working && turn?.state === 'completed' && turn.turnId !== turnId
                },
                { timeout: 30000 }
              )
              .toBe(true)
            const state = await read()
            expect(state.sessionId).toBe(sessionId)
            turnId = state.latestTurn!.turn.turnId
            for (const prior of gateway.turns.slice(0, i + 1)) {
              for (const [role, text] of [
                ['user', prior.prompt],
                ['assistant', prior.answer]
              ]) {
                expect(
                  state.items.filter(
                    ({ body }) =>
                      body.role === role && JSON.stringify(body.blocks ?? []).includes(text)
                  )
                ).toHaveLength(1)
              }
            }
            expect(gateway.seen).toEqual(
              gateway.turns
                .slice(0, i + 1)
                .map((_, number) => ({ number, model, continued: number === 1 }))
            )
            const live = cliProcesses()
            expect(live).toHaveLength(1)
            expect(realpathSync.native(live[0].ExecutablePath)).toBe(exe)
            if (i) {
              expect(live[0].ProcessId).toBe(pid)
              expect(gateway.probes()).toBe(baseline)
            } else {
              baseline = gateway.probes()
              pid = live[0].ProcessId
            }
            return `同一会话已完成 ${i + 1} 轮。指定模型对测试问题的正式请求 ${gateway.seen.length} 次，单令牌请求累计 ${gateway.probes()} 次。界面与历史均有对应回复。`
          },
          ids
        )
      }
    } finally {
      await proof.close()
    }
  }
)
