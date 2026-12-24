import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { Bot } from '../../../../../../../shared/bot-types'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../../../shared/execution-host/execution-host'
import { folderWorkspaceKey } from '../../../../../../../shared/workspace/identity/workspace-scope'
import { createOrcaSessionId } from '../../../../../../../shared/agent-session/identity/orca-session-address'
import {
  peerCoordinatorCaller,
  type OrchestrationEntryCaller,
  type OrchestrationSessionCaller
} from '../../../../../orchestration/addressing/orchestration-caller-identity'
import type { WorkerStartInput } from './worker-start-input'
import {
  applyBotWorkerRulesToStartParams,
  botWorkerRulesHeading,
  loadBotWorkerRules,
  resolveSafeBotWorkerRulesPath,
  withInheritedBotWorkerRules,
  type BotWorkerRulesRuntime
} from './bot-worker-rules'

const tempDirs: string[] = []

function makeTempBotsRoot(): string {
  const dir = mkdtempSync(join(tmpdir(), 'bw-bot-worker-rules-'))
  tempDirs.push(dir)
  return dir
}

function makeBot(id: string, folder: string, workspaceId: string): Bot {
  return {
    id,
    name: folder,
    hostId: LOCAL_EXECUTION_HOST_ID,
    folder,
    folderWorkspaceId: workspaceId,
    agent: 'codex',
    avatar: 'crab',
    paused: false,
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    members: [],
    slack: null,
    chatSessionId: null,
    linear: null,
    github: null,
    createdAt: 1,
    updatedAt: 1
  }
}

function makeSessionCaller(sessionId: string, workspaceId: string): OrchestrationSessionCaller {
  const id = createOrcaSessionId(() => sessionId)
  return {
    address: `orca_session_id:${id}`,
    terminalHandle: null,
    paneKey: null,
    orcaSessionId: id,
    sessionId: id,
    workspaceId: folderWorkspaceKey(workspaceId)
  }
}

function makeRuntime(bots: Bot[], enabled = true): BotWorkerRulesRuntime {
  return {
    bots: {
      enabled: () => enabled,
      list: () => bots
    },
    lookAround: {
      botOfLook: () => null
    }
  }
}

function makeStartParams(overrides: Partial<WorkerStartInput> = {}): WorkerStartInput {
  return {
    from: 'orca_session_id:caller-1',
    spec: 'Fix login redirect bug and add unit tests',
    worktree: 'new-child',
    agent: 'codex',
    ...overrides
  }
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('bot WORKER.md inheritance', () => {
  it.each(['antigravity', 'claude', 'codex', 'grok'] as const)(
    'injects initiating bot WORKER.md for %s workers, preserves taskTitle, and attaches white-box receipt',
    async (agent) => {
      const botsRoot = makeTempBotsRoot()
      const botDir = join(botsRoot, 'alpha-bot')
      mkdirSync(botDir, { recursive: true })
      const rulesText = '- Always run typecheck before finishing.\n- Never merge PRs automatically.'
      writeFileSync(join(botDir, 'WORKER.md'), rulesText, 'utf8')

      const bot = makeBot('bot-alpha', 'alpha-bot', 'ws-alpha')
      const runtime = makeRuntime([bot])
      const caller = makeSessionCaller('11111111-1111-4111-8111-111111111111', 'ws-alpha')
      const original = makeStartParams({ agent })

      const { params, inheritedRules } = await applyBotWorkerRulesToStartParams(
        original,
        { runtime, orchestrationCaller: caller },
        { botsRoot }
      )

      const heading = botWorkerRulesHeading('alpha-bot/WORKER.md')
      expect(params.spec).toBe(`${heading}\n\n${rulesText}\n\n---\n\n${original.spec}`)
      expect(params.taskTitle).toBe('Fix login redirect bug and add unit tests')
      expect(inheritedRules).toEqual({
        source: 'alpha-bot/WORKER.md',
        bytes: Buffer.byteLength(rulesText, 'utf8')
      })

      const receipt = withInheritedBotWorkerRules(
        { dispatchId: 'ctx_1', taskId: 'task_1', state: 'ready' },
        inheritedRules
      )
      expect(receipt).toEqual({
        dispatchId: 'ctx_1',
        taskId: 'task_1',
        state: 'ready',
        inheritedRules: {
          source: 'alpha-bot/WORKER.md',
          bytes: Buffer.byteLength(rulesText, 'utf8')
        }
      })
    }
  )

  it('keeps zero-change fallback when WORKER.md is missing, empty, or caller is not a bot', async () => {
    const botsRoot = makeTempBotsRoot()
    mkdirSync(join(botsRoot, 'empty-bot'), { recursive: true })
    writeFileSync(join(botsRoot, 'empty-bot', 'WORKER.md'), '   \n\t  ', 'utf8')
    mkdirSync(join(botsRoot, 'no-rules-bot'), { recursive: true })

    const emptyBot = makeBot('bot-empty', 'empty-bot', 'ws-empty')
    const noRulesBot = makeBot('bot-none', 'no-rules-bot', 'ws-none')
    const runtime = makeRuntime([emptyBot, noRulesBot])
    const original = makeStartParams()

    const missingResult = await applyBotWorkerRulesToStartParams(
      original,
      {
        runtime,
        orchestrationCaller: makeSessionCaller('22222222-2222-4222-8222-222222222222', 'ws-none')
      },
      { botsRoot }
    )
    expect(missingResult.params).toBe(original)
    expect(missingResult.inheritedRules).toBeUndefined()

    const emptyResult = await applyBotWorkerRulesToStartParams(
      original,
      {
        runtime,
        orchestrationCaller: makeSessionCaller('33333333-3333-4333-8333-333333333333', 'ws-empty')
      },
      { botsRoot }
    )
    expect(emptyResult.params).toBe(original)
    expect(emptyResult.inheritedRules).toBeUndefined()

    const nonBotResult = await applyBotWorkerRulesToStartParams(
      original,
      {
        runtime,
        orchestrationCaller: makeSessionCaller(
          '44444444-4444-4444-8444-444444444444',
          'ws-user-repo'
        )
      },
      { botsRoot }
    )
    expect(nonBotResult.params).toBe(original)
    expect(nonBotResult.inheritedRules).toBeUndefined()

    const peerCaller: OrchestrationEntryCaller = peerCoordinatorCaller({
      run_id: 'run_1',
      conversation_id: 'conv_1',
      peer_fingerprint: 'fp_1',
      home_run_id: 'home_run_1',
      home_label: 'remote-mac',
      state: 'open',
      created_at: '2026-12-24T00:00:00.000Z'
    })
    const peerResult = await applyBotWorkerRulesToStartParams(
      original,
      { runtime, orchestrationCaller: peerCaller },
      { botsRoot }
    )
    expect(peerResult.params).toBe(original)
    expect(peerResult.inheritedRules).toBeUndefined()
  })

  it('isolates WORKER.md across different bots without cross-contamination', async () => {
    const botsRoot = makeTempBotsRoot()
    mkdirSync(join(botsRoot, 'bot-a'), { recursive: true })
    mkdirSync(join(botsRoot, 'bot-b'), { recursive: true })
    writeFileSync(join(botsRoot, 'bot-a', 'WORKER.md'), 'Rule strictly for Bot A', 'utf8')
    writeFileSync(join(botsRoot, 'bot-b', 'WORKER.md'), 'Rule strictly for Bot B', 'utf8')

    const botA = makeBot('id-a', 'bot-a', 'ws-a')
    const botB = makeBot('id-b', 'bot-b', 'ws-b')
    const runtime = makeRuntime([botA, botB])
    const original = makeStartParams()

    const resA = await applyBotWorkerRulesToStartParams(
      original,
      {
        runtime,
        orchestrationCaller: makeSessionCaller('55555555-5555-4555-8555-555555555555', 'ws-a')
      },
      { botsRoot }
    )
    const resB = await applyBotWorkerRulesToStartParams(
      original,
      {
        runtime,
        orchestrationCaller: makeSessionCaller('66666666-6666-4666-8666-666666666666', 'ws-b')
      },
      { botsRoot }
    )

    expect(resA.params.spec).toContain('Rule strictly for Bot A')
    expect(resA.params.spec).not.toContain('Rule strictly for Bot B')
    expect(resA.inheritedRules?.source).toBe('bot-a/WORKER.md')

    expect(resB.params.spec).toContain('Rule strictly for Bot B')
    expect(resB.params.spec).not.toContain('Rule strictly for Bot A')
    expect(resB.inheritedRules?.source).toBe('bot-b/WORKER.md')
  })

  it('is idempotent and skips duplicate injection when spec already contains the marker', async () => {
    const botsRoot = makeTempBotsRoot()
    mkdirSync(join(botsRoot, 'alpha-bot'), { recursive: true })
    writeFileSync(join(botsRoot, 'alpha-bot', 'WORKER.md'), 'Must follow rule X', 'utf8')

    const bot = makeBot('bot-alpha', 'alpha-bot', 'ws-alpha')
    const runtime = makeRuntime([bot])
    const caller = makeSessionCaller('77777777-7777-4777-8777-777777777777', 'ws-alpha')

    const first = await applyBotWorkerRulesToStartParams(
      makeStartParams(),
      { runtime, orchestrationCaller: caller },
      { botsRoot }
    )
    expect(first.inheritedRules?.source).toBe('alpha-bot/WORKER.md')

    const second = await applyBotWorkerRulesToStartParams(
      first.params,
      { runtime, orchestrationCaller: caller },
      { botsRoot }
    )
    expect(second.params).toBe(first.params)
    expect(second.inheritedRules).toBeUndefined()
    expect(second.params.spec?.split('## Bot Worker Rules (inherited from ').length).toBe(2)

    const htmlMarked = makeStartParams({
      spec: '<!-- bot-worker-rules:v1 source=alpha-bot/WORKER.md -->\n\nExisting rules\n\nTask body'
    })
    const third = await applyBotWorkerRulesToStartParams(
      htmlMarked,
      { runtime, orchestrationCaller: caller },
      { botsRoot }
    )
    expect(third.params).toBe(htmlMarked)
    expect(third.inheritedRules).toBeUndefined()
  })

  it('blocks traversal paths, symlink escapes, and safely truncates oversized UTF-8 WORKER.md', async () => {
    const botsRoot = makeTempBotsRoot()
    expect(resolveSafeBotWorkerRulesPath(botsRoot, '../outside')).toBeNull()
    expect(resolveSafeBotWorkerRulesPath(botsRoot, '..')).toBeNull()
    expect(resolveSafeBotWorkerRulesPath(botsRoot, '.')).toBeNull()
    expect(resolveSafeBotWorkerRulesPath(botsRoot, 'nested/bot')).toBeNull()
    expect(resolveSafeBotWorkerRulesPath(botsRoot, 'nested\\bot')).toBeNull()
    expect(resolveSafeBotWorkerRulesPath(botsRoot, 'bad\0bot')).toBeNull()
    expect(resolveSafeBotWorkerRulesPath(botsRoot, '   ')).toBeNull()

    // Symlink escape check (skip assertion if OS blocks symlink creation without privileges)
    const outsideFile = join(botsRoot, 'secret-outside.md')
    writeFileSync(outsideFile, 'TOP SECRET', 'utf8')
    const symlinkBotDir = join(botsRoot, 'symlink-bot')
    mkdirSync(symlinkBotDir, { recursive: true })
    let symlinkCreated = false
    try {
      symlinkSync(outsideFile, join(symlinkBotDir, 'WORKER.md'))
      symlinkCreated = true
    } catch {
      symlinkCreated = false
    }
    if (symlinkCreated) {
      expect(await loadBotWorkerRules('symlink-bot', { botsRoot })).toBeNull()
    }

    // Oversized multi-byte UTF-8 content truncation check
    const bigBotDir = join(botsRoot, 'big-bot')
    mkdirSync(bigBotDir, { recursive: true })
    const chineseLine = '这是一条包含中文字符的规则条目。\n'
    writeFileSync(join(bigBotDir, 'WORKER.md'), chineseLine.repeat(40), 'utf8')

    const loaded = await loadBotWorkerRules('big-bot', { botsRoot, maxBytes: 100 })
    expect(loaded).not.toBeNull()
    expect(loaded?.truncated).toBe(true)
    expect(loaded?.content).toContain('[Truncated to 100 B limit]')
    expect(loaded?.content).not.toContain('\uFFFD')
    expect(loaded?.bytes).toBe(Buffer.byteLength(loaded!.content, 'utf8'))
  })
})
