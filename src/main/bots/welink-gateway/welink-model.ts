import { withTimeout } from '../../../shared/concurrency/promise-timeout-fallback'
import { randomUUID } from 'node:crypto'
import { getAgentSessionOptionCatalog } from '../../../shared/agent-session/options/agent-session-option-catalog'
import {
  applyStructuredAgentSessionOptions,
  createStructuredAgentSessionOptionState
} from '../../../shared/agent-session/options/structured-agent-session-options'
import { structuredAgentSessionOptionSnapshot } from '../../../shared/agent-session/options/view/structured-agent-session-option-snapshot'
import { dispatchStructuredAgentSessionComposerCommand } from '../../../shared/agent-session/view/structured-agent-session-composer'
import { computeAgentSessionPayloadFingerprint } from '../../../shared/agent-session/lifecycle/operations/agent-session-mutation-envelope'
import { createStructuredAgentSessionOperationId } from '../../../shared/agent-session/lifecycle/operations/structured-agent-session-mutation'
import { structuredAgentSessionConversationFence } from '../../native-chat/agent-session-wire/host/structured-agent-session-provider-child'
import type { ChatTurn, WelinkBotDriverDeps } from './welink-bot-driver'

export async function modelCommand(
  turn: ChatTurn,
  deps: WelinkBotDriverDeps,
  sessionId: string
): Promise<string> {
  const host = deps.sessionHost()
  const agent = host?.deps.store.getConversation(sessionId)?.provider
  const seed = agent && getAgentSessionOptionCatalog(agent)
  const failure = '当前会话无法切换模型，请在 Monica 查看。'
  if (!host || !agent || !seed) {
    return failure
  }
  const expectedRuntimeFence = structuredAgentSessionConversationFence(host.deps.store, sessionId)
  const options = await withTimeout(host.readOptions(sessionId), 10000, undefined)
  if (!options) {
    return '读取模型超时，请稍后再试。'
  }
  if (deps.conversations.mode().epoch !== turn.mode.epoch) {
    return failure
  }
  const snapshot = structuredAgentSessionOptionSnapshot(
    applyStructuredAgentSessionOptions(
      createStructuredAgentSessionOptionState(agent, seed),
      seed,
      options
    )
  )
  const model = snapshot.find((row) => row.id === 'model')
  if (model?.kind.type !== 'select') {
    return failure
  }
  const choices = model.kind.choices.filter(
    (choice) => choice.value && options.models.some((m) => m.id === choice.value)
  )
  const scope = turn.groupId && !turn.mode.parallel ? '全群共享会话' : '你的会话'
  let message = failure
  const result = await dispatchStructuredAgentSessionComposerCommand(
    `/model${turn.text.slice(6)}`,
    {
      agent,
      snapshot,
      invokeAction: async () => {
        message = [
          `${scope}当前模型：${options.current.model || '未知'}`,
          ...choices.map((item) => `${item.label} (${item.value})`),
          model.settable && choices.length
            ? '发送 /model 模型ID 切换。候选未检测实时可用性。'
            : failure
        ].join('\n')
        return true
      },
      setOption: async (key, value) => {
        if (
          key !== 'model' ||
          typeof value !== 'string' ||
          !model.settable ||
          !choices.some((c) => c.value === value)
        ) {
          message = '未找到可切换的模型，请发送 /model 查看候选。'
          return false
        }
        if (
          deps.getBot()?.paused !== false ||
          deps.turnRunning(sessionId) ||
          deps.conversations.sessionFor(turn.toolSessionId, turn.sender, turn.mode) !== sessionId
        ) {
          return false
        }
        const fields = { key, value }
        const response = await host.mutations.setOption(
          { callerKey: 'trusted-local:welink' },
          {
            envelope: {
              sessionId,
              expectedRuntimeFence,
              clientOperationId: createStructuredAgentSessionOperationId(randomUUID, Date.now()),
              payloadFingerprint: computeAgentSessionPayloadFingerprint({
                method: 'agentSession.setOption',
                sessionId,
                fields
              })
            },
            ...fields
          }
        )
        if (response.ok) {
          message = `${scope}已提交模型选择：${value}。可用 /status 查看。`
        }
        return response.ok
      }
    }
  )
  return result.handled ? message : failure
}
