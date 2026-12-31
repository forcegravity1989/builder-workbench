import { supportsWelinkSmart } from '../../../shared/workbench/welink-project-bot'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import type { Bot } from '../../../shared/bot-types'

export async function generateRoute(
  bot: Bot,
  prompt: string,
  signal: AbortSignal
): Promise<string> {
  const { runGenerationRequest } = await import('../../text-generation/agent-generation-request')
  const { spawnSourceControlAgent } =
    await import('../../text-generation/execution/source-control-agent-launch')
  const { cancelLocalGeneration } =
    await import('../../text-generation/execution/source-control-generation-lanes')
  const { getCommitMessageAgentSpec } =
    await import('../../../shared/source-control/ai/generation/commit-message-agent-spec')
  const agentId = bot.agent
  if (!supportsWelinkSmart(agentId)) {
    throw new Error('Unsupported routing agent')
  }
  const model = bot.launch?.model || getCommitMessageAgentSpec(agentId)?.defaultModelId
  if (!model) {
    throw new Error('No routing model')
  }
  const cwd = await mkdtemp(join(tmpdir(), 'welink-route-'))
  const stop = () => cancelLocalGeneration('welink-route', cwd)
  signal.addEventListener('abort', stop, { once: true })
  try {
    signal.throwIfAborted()
    const result = await runGenerationRequest({
      operation: 'welink-route',
      prompt,
      params: { agentId, model },
      target: { kind: 'local', cwd },
      spawnAgent: spawnSourceControlAgent,
      shouldExecute: () => !signal.aborted
    })
    if (!result.success) {
      throw new Error('Routing failed')
    }
    return result.rawOutput
  } finally {
    signal.removeEventListener('abort', stop)
    await rm(cwd, { recursive: true, force: true })
  }
}
