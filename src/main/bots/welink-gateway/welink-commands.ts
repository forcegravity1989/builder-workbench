import type { WelinkGroupMode } from './welink-group-mode'
import { parseNativeChatSideChatDraft } from '../../../shared/native-chat/input/commands/native-chat-side-chat-command'
import { laneKey, type ChatInput } from './welink-chat-routing'
import { withTimeout } from '../../../shared/concurrency/promise-timeout-fallback'
import { modelCommand } from './welink-model'
import { CompactInstructions } from '../../../shared/rpc-contract/structured-agent-session/structured-agent-session-message-params'
import { randomUUID } from 'node:crypto'
import { dispatchStructuredAgentSessionComposerCommand } from '../../../shared/agent-session/view/structured-agent-session-composer'
import { CONVERSATION_COMMANDS } from '../../../shared/agent-session/view/structured-agent-session-slash-menu'
import {
  agentSessionConversationCommandFields,
  isAgentSessionConversationCommand,
  type AgentSessionConversationCommand
} from '../../../shared/agent-session/conversation-context/agent-session-conversation-command'
import { computeAgentSessionPayloadFingerprint } from '../../../shared/agent-session/lifecycle/operations/agent-session-mutation-envelope'
import { createStructuredAgentSessionOperationId } from '../../../shared/agent-session/lifecycle/operations/structured-agent-session-mutation'
import { structuredAgentSessionConversationFence } from '../../native-chat/agent-session-wire/host/structured-agent-session-provider-child'
import type { ChatTurn, WelinkBotDriverDeps } from './welink-bot-driver'

export const COPY = {
  unavailable: '机器人当前不可用，请在 Monica 确认已启用 Bots。',
  noProgress: '暂时读不到主任务本轮进展，请稍后再试。',
  queued: '已排队：当前任务完成后按顺序执行。',
  askStopped:
    '这一轮在等待交互式确认，群聊暂不支持。已停止本轮，请直接在群里发消息补充信息后继续。',
  newConversation: '好的，下一条消息将开始一个新会话。',
  cancelBlocked: '当前有任务正在执行，请先 /cancel 再开新会话。',
  cancelled: '已请求中止在途任务。',
  cancelFailed: '无法中止在途任务，请在 Monica 查看会话。',
  nothingRunning: '当前没有在途任务。',
  emptyText: '（本轮没有文本输出，执行过程可在 Monica 的 bot 会话中查看。）',
  unreadable: '本轮结果未能读回，请到 Monica 的 bot 会话查看。',
  failedPrefix: '本轮执行失败：'
}

// Only a mention of this bot may introduce a control command. Preserve ordinary chat verbatim.
export function commandText(raw: string, ...names: (string | undefined)[]): string {
  const clean = raw.replace(/^[\s\u200b-\u200f\u2060]+|[\s\u200b-\u200f\u2060]+$/gu, '')
  for (const name of names) {
    if (name && clean.startsWith(`@${name}`)) {
      const candidate = clean.slice(name.length + 1).replace(/^[\s\u200b-\u200f\u2060]+/u, '')
      if (isCommand(candidate)) {
        return candidate
      }
    }
  }
  return isCommand(clean) ? clean : raw
}

const descriptions: Record<AgentSessionConversationCommand, string> = {
  clear: '清空当前会话上下文',
  compact: '压缩当前会话上下文'
}

export async function routeCommand(
  turn: ChatTurn,
  deps: WelinkBotDriverDeps,
  reply: (message: string) => void,
  reset: () => void,
  admitted: number,
  waiting: number,
  limit: number,
  invalidate?: (sessionId: string) => void
): Promise<void> {
  const { toolSessionId, sender, mode, text } = turn
  const { parallel } = mode
  const command = commandToken(text)
  const sessionId = deps.conversations.sessionFor(toolSessionId, sender, mode)
  switch (command) {
    case '/new': {
      if (!(mode.smart && turn.groupId) && sessionId && deps.turnRunning(sessionId)) {
        reply(COPY.cancelBlocked)
        return
      }
      deps.conversations.resetOrcaSession(toolSessionId, sender, mode)
      reset()
      reply(COPY.newConversation)
      return
    }
    case '/cancel': {
      if (sessionId && deps.turnRunning(sessionId)) {
        const accepted = await deps.stopTurn(sessionId).catch(() => false)
        reply(accepted ? COPY.cancelled : COPY.cancelFailed)
      } else {
        reply(COPY.nothingRunning)
      }
      return
    }
    case '/status': {
      const status = deps.connection.currentStatus
      const host = deps.sessionHost()
      const scope =
        mode.smart && turn.groupId
          ? '群聊 · 最近参与的共享话题'
          : turn.groupId
            ? parallel
              ? '群聊 · 个人会话'
              : '群聊 · 全群共享'
            : '私聊'
      const model =
        sessionId && host
          ? await withTimeout(
              host
                .readOptions(sessionId)
                .then((options) => options.current.model)
                .catch(() => undefined),
              500,
              undefined
            )
          : undefined
      const detail = `${scope} · 当前模型：${model || '未知'}`
      const connection =
        status.state === 'open'
          ? '网关已连接'
          : status.state === 'connecting'
            ? '网关连接中'
            : status.state === 'unconfigured'
              ? '未配置凭据'
              : `网关未连接${status.reason ? `（${status.reason}）` : ''}`
      const report = (summary: string) => reply([connection, detail, summary].join('\n'))
      if (!parallel) {
        const session = sessionId
          ? deps.turnRunning(sessionId)
            ? '会话在途执行中'
            : '会话空闲'
          : '尚无会话（下一条消息开始）'
        report(session)
        return
      }
      const session = sessionId
        ? deps.turnRunning(sessionId)
          ? '你的会话在途执行中'
          : '你的会话空闲'
        : mode.smart
          ? '你尚未参与话题'
          : '你尚无自己的会话'

      const parallelLine = `群聊并行，在途请求 ${admitted - waiting}/${limit}${
        waiting ? `，排队 ${waiting} 个` : ''
      }`
      report(`${session}\n${parallelLine}`)
      return
    }
  }
  const host = deps.sessionHost()
  const record = sessionId && host?.deps.store.getConversation(sessionId)
  const caps = record && host ? host.deps.agents.capabilities(record.provider) : undefined
  const supported: AgentSessionConversationCommand[] = caps?.compact
    ? ['clear', 'compact']
    : ['clear']
  const help = [
    mode.smart && turn.groupId
      ? '命令作用于你最近参与的共享话题，取消和清空会影响其他参与者。/new 仅让你的下一条消息另开话题。'
      : parallel
        ? '可用命令（只影响你自己）：'
        : '可用命令：',
    '/new 开始新会话',
    ...CONVERSATION_COMMANDS.flatMap(({ name }) =>
      isAgentSessionConversationCommand(name) && supported.includes(name)
        ? [`/${name} ${descriptions[name]}`]
        : []
    ),
    '/cancel 中止在途任务',
    '/btw 问题 主任务执行时可问本轮进展，空闲时从最近已完成的回答插问',
    '/side 问题 始终从最近已完成的回答插问，两种插问都不打断主任务',
    '/model 查看候选，/model 模型ID 切换当前会话模型',
    '/status 查看模型、会话范围和执行状态',
    '/help 显示本帮助'
  ].join('\n')
  const name = command.slice(1)
  if (command === '/model') {
    if (!sessionId) {
      return reply('尚无会话，请先发送消息。')
    }
    if (deps.getBot()?.paused) {
      return reply(COPY.unavailable)
    }
    if (deps.turnRunning(sessionId) && text.trim().length > 6) {
      return reply('当前有任务正在执行，请等待完成或先 /cancel。')
    }
    return reply(
      await modelCommand(turn, deps, sessionId).catch(
        () => '无法读取或切换模型，请在 Monica 查看。'
      )
    )
  }
  if (isAgentSessionConversationCommand(name)) {
    if (!sessionId) {
      return reply('尚无会话，请先发送消息。')
    }
    if (!host || !record || deps.getBot()?.paused) {
      return reply(COPY.unavailable)
    }
    if (deps.turnRunning(sessionId)) {
      return reply('当前有任务正在执行，请等待完成或先 /cancel。')
    }
    if (!supported.includes(name)) {
      return reply('当前会话不支持该命令。')
    }
    const failure = '命令未确认完成，请在 Monica 查看会话。'
    try {
      const result = await dispatchStructuredAgentSessionComposerCommand(
        command + text.slice(command.length),
        {
          snapshot: [],
          setOption: async () => false,
          invokeAction: async () => false,
          conversationCommands: supported,
          compactInstructions: caps?.compactInstructions,
          runConversationCommand: async (action, instructions) => {
            if (
              instructions !== undefined &&
              !CompactInstructions.safeParse(instructions).success
            ) {
              return { accepted: false, error: 'invalid' }
            }
            const response = await host.conversationCommand(
              { callerKey: 'trusted-local:welink' },
              {
                envelope: {
                  sessionId,
                  clientOperationId: createStructuredAgentSessionOperationId(
                    randomUUID,
                    Date.now()
                  ),
                  expectedRuntimeFence: structuredAgentSessionConversationFence(
                    host.deps.store,
                    sessionId
                  ),
                  payloadFingerprint: computeAgentSessionPayloadFingerprint({
                    method: 'agentSession.conversationCommand',
                    sessionId,
                    fields: agentSessionConversationCommandFields(action, { instructions })
                  })
                },
                command: action,
                instructions,
                userSend: true
              }
            )
            if (!response.ok || response.value.state !== 'completed' || response.value.error) {
              return { accepted: false, error: failure }
            }
            const replacement = response.value.replacementSessionId
            if (mode.smart && turn.groupId) {
              if (name === 'clear' || (replacement && replacement !== sessionId)) {
                invalidate?.(sessionId)
              }
              const entry = deps.conversations.get(toolSessionId)
              if (
                entry?.modeEpoch === mode.epoch &&
                entry.topics?.some((t) => t.sessionId === sessionId)
              ) {
                deps.conversations.put({
                  ...entry,
                  topics: entry.topics.flatMap((t) =>
                    t.sessionId !== sessionId
                      ? [t]
                      : name === 'clear'
                        ? []
                        : [{ ...t, sessionId: replacement ?? sessionId }]
                  ),
                  senderSessions: Object.fromEntries(
                    Object.entries(entry.senderSessions).map(([key, id]) => [
                      key,
                      id === sessionId ? (replacement ?? id) : id
                    ])
                  )
                })
              }
            }
            if (
              replacement &&
              deps.conversations.sessionFor(toolSessionId, sender, mode) === sessionId
            ) {
              deps.conversations.setOrcaSession(toolSessionId, sender, mode, replacement)
            }
            return { accepted: true, error: null }
          }
        }
      )
      reply(
        result.accepted
          ? name === 'clear'
            ? '已清空当前会话上下文。'
            : '已提交上下文压缩请求。'
          : result.error === failure
            ? failure
            : `命令参数不支持，请单独发送 ${command}。`
      )
    } catch {
      reply(failure)
    }
    return
  }
  reply(command === '/help' ? help : `未知命令 ${command}\n${help}`)
}

// Context changes must finish before a following message selects its session.
export function independentCommand(text: string, smart = false): boolean {
  return (
    isCommand(text) &&
    !(smart && commandToken(text) === '/new') &&
    commandToken(text) !== '/model' &&
    !isAgentSessionConversationCommand(commandToken(text).slice(1))
  )
}

function commandToken(text: string): string {
  const space = text.search(/\s|\/:um_begin\{/)
  return (space === -1 ? text : text.slice(0, space)).toLowerCase()
}

export function isCommand(text: string): boolean {
  // WeLink image markers are chat content.
  return text.startsWith('/') && !text.startsWith('/:um_begin{')
}

export function chatLane(input: ChatInput, mode: WelinkGroupMode) {
  const side = parseNativeChatSideChatDraft(input.text)
  const independent = independentCommand(input.text, mode.smart)
  const key = side
    ? `side:${laneKey(input, mode, false)}`
    : mode.smart && !independent
      ? JSON.stringify(['topics', input.toolSessionId, mode.epoch])
      : laneKey(input, mode, independent)
  return { key, side }
}
