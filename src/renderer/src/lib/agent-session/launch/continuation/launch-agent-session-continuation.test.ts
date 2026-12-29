import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentLaunchRoute } from '@/lib/agent-session/launch/routing/agent-launch-routing'
import type { LaunchAgentInNewTabArgs } from '@/lib/agent-session/launch/new-tab/launch-agent-in-new-tab-args'

const { launchAgentInNewTabWithOutcome } = vi.hoisted(() => ({
  launchAgentInNewTabWithOutcome: vi.fn()
}))

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }))
vi.mock('@/store/index', () => ({
  useAppStore: {
    getState: () => ({ settings: {}, getKnownWorktreeById: () => undefined })
  }
}))
vi.mock('@/lib/agent-session/launch/inventory/agent-detection-target-inventory', () => ({
  ensureDetectedAgentsForWorktree: vi.fn()
}))
vi.mock('../inventory/host-chat-program-acquisition', () => ({
  AgentLaunchChoiceCancelled: class extends Error {},
  acquireAgentLaunchChoices: vi.fn(async () => ({
    detected: ['claude', 'codex'],
    offered: ['claude', 'codex']
  }))
}))
vi.mock('@/lib/workspace/ownership/resolved-worktree-execution-host', () => ({
  getResolvedExecutionHostIdForWorktree: () => null
}))
vi.mock('@/lib/agent-session/launch/new-tab/launch-agent-in-new-tab', () => ({
  launchAgentInNewTabWithOutcome
}))

vi.mock(import('../../../../../../shared/updater/release-channel'), async (original) => ({
  ...(await original()),
  IS_WORKBENCH_BUILD: true
}))
import { buildAgentSessionContinuationPrompt } from '../../../../../../shared/agent-session/conversation-context/agent-session-continuation'
import { launchAgentSessionContinuation } from './launch-agent-session-continuation'

async function checkBackgroundHandoff(route: AgentLaunchRoute) {
  const capturedText = 'Keep source.txt unchanged.\nRead the release notes.'
  const prompt = buildAgentSessionContinuationPrompt(
    { sourceAgent: 'codex', sourceKind: 'chat', capturedText },
    'focused'
  )
  if (!prompt) {
    throw new Error('Missing continuation prompt')
  }
  const launch = () =>
    launchAgentSessionContinuation({
      agent: 'claude',
      prompt,
      worktreeId: 'copied-tree',
      activate: false,
      launchChoice: { agent: 'claude', route },
      launchSource: 'sidebar'
    })
  const chat = route === 'structured-native-chat'
  const outcome = (success: boolean) =>
    chat
      ? {
          surface: { kind: 'local-chat', tabId: 'new-chat' },
          structuredSettlement: Promise.resolve(
            success
              ? { kind: 'structured', sessionId: 'copied-chat' }
              : { kind: 'failed', error: new Error('declined') }
          )
        }
      : {
          surface: { kind: 'local-terminal', tabId: 'new-terminal' },
          terminalCompletion: Promise.resolve({
            outcome: { status: success ? 'created' : 'failed' }
          })
        }
  launchAgentInNewTabWithOutcome
    .mockReturnValueOnce(outcome(false))
    .mockReturnValueOnce(outcome(true))
  await expect(launch()).resolves.toBe(false)
  await expect(launch()).resolves.toBe(true)
  const delivered: LaunchAgentInNewTabArgs = launchAgentInNewTabWithOutcome.mock.lastCall![0]
  expect(delivered).toMatchObject({
    activate: false,
    backgroundContinuation: true,
    worktreeId: 'copied-tree',
    agentSessionLaunchPlan: { route }
  })
  expect(delivered.prompt).toMatch(/^请根据以下上下文继续之前在 Monica 会话中的工作。/)
  expect(delivered.prompt).toContain(capturedText)
}

async function launchClaudeHandoff(route: AgentLaunchRoute): Promise<LaunchAgentInNewTabArgs> {
  launchAgentInNewTabWithOutcome.mockReturnValue({
    surface: { kind: 'local-chat', tabId: 'tab-1' },
    pasteDraftAfterLaunch: false
  })
  await expect(
    launchAgentSessionContinuation({
      agent: 'claude',
      prompt: 'Continue the previous session.',
      worktreeId: 'wt-1',
      launchChoice: { agent: 'claude', route },
      launchSource: 'sidebar'
    })
  ).resolves.toBe(true)
  expect(launchAgentInNewTabWithOutcome).toHaveBeenCalledTimes(1)
  return launchAgentInNewTabWithOutcome.mock.calls[0][0]
}

describe('launchAgentSessionContinuation prompt delivery', () => {
  beforeEach(() => {
    launchAgentInNewTabWithOutcome.mockReset()
  })

  it('submits a Claude native chat but keeps a draft for its declined-chat terminal fallback', async () => {
    const args = await launchClaudeHandoff('structured-native-chat')

    expect(args.agentSessionLaunchPlan?.route).toBe('structured-native-chat')
    expect(args.agentSessionLaunchPlan?.promptDelivery).toBe('submit-after-ready')
    expect(args.promptDelivery).toBe('draft')
    await checkBackgroundHandoff('structured-native-chat')
  })

  it('leaves a Claude handoff planned as a terminal as a draft', async () => {
    const args = await launchClaudeHandoff('terminal-tui')

    expect(args.agentSessionLaunchPlan?.route).toBe('terminal-tui')
    expect(args.agentSessionLaunchPlan?.promptDelivery).toBe('draft')
    expect(args.promptDelivery).toBe('draft')
    await checkBackgroundHandoff('terminal-tui')
  })
})
