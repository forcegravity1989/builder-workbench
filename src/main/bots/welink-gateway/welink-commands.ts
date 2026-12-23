import type { ChatTurn, WelinkBotDriverDeps } from './welink-bot-driver'

export const COPY = {
  unavailable: '机器人当前不可用，请在 Monica 确认已启用 Bots。',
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
  failedPrefix: '本轮执行失败：',
  help: [
    '可用命令：',
    '/new 开始新会话',
    '/clear 同 /new',
    '/cancel 中止在途任务',
    '/status 查看网关与会话状态',
    '/help 显示本帮助'
  ].join('\n'),
  helpParallel: [
    '可用命令：',
    '/new 开始新会话（只影响你自己）',
    '/clear 同 /new',
    '/cancel 中止你的在途任务',
    '/status 查看网关与你的会话状态',
    '/help 显示本帮助'
  ].join('\n')
}

export async function routeCommand(
  turn: ChatTurn,
  deps: WelinkBotDriverDeps,
  reply: (message: string) => void,
  reset: () => void,
  admitted: number,
  waiting: number,
  limit: number
): Promise<void> {
  const { toolSessionId, sender, mode, text } = turn
  const { parallel } = mode
  const space = text.search(/\s|\/:um_begin\{/)
  const command = (space === -1 ? text : text.slice(0, space)).toLowerCase()
  const sessionId = deps.conversations.sessionFor(toolSessionId, sender, mode)
  const help = parallel ? COPY.helpParallel : COPY.help
  switch (command) {
    case '/help':
      reply(help)
      return
    case '/new':
    case '/clear': {
      if (sessionId && deps.turnRunning(sessionId)) {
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
      const connection =
        status.state === 'open'
          ? '网关已连接'
          : status.state === 'connecting'
            ? '网关连接中'
            : status.state === 'unconfigured'
              ? '未配置凭据'
              : `网关未连接${status.reason ? `（${status.reason}）` : ''}`
      if (!parallel) {
        const session = sessionId
          ? deps.turnRunning(sessionId)
            ? '会话在途执行中'
            : '会话空闲'
          : '尚无会话（下一条消息开始）'
        reply(`${connection}\n${session}`)
        return
      }
      const session = sessionId
        ? deps.turnRunning(sessionId)
          ? '你的会话在途执行中'
          : '你的会话空闲'
        : '你尚无自己的会话'

      const parallelLine = `群聊并行，在途请求 ${admitted - waiting}/${limit}${
        waiting ? `，排队 ${waiting} 个` : ''
      }`
      reply(`${connection}\n${session}\n${parallelLine}`)
      return
    }
    default:
      reply(`未知命令 ${command}\n${help}`)
  }
}

export function isCommand(text: string): boolean {
  // WeLink image markers are chat content.
  return text.startsWith('/') && !text.startsWith('/:um_begin{')
}
