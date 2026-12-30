import { gatewayEvent } from './welink-diagnostics'
import type { ChatTurn, WelinkBotDriverDeps } from './welink-bot-driver'
import type { BotRunSend } from '../bot-run-turn-watch'
import { OWNER_ACTS_FOR } from '../../../shared/bots/bot-acts-for'
import { sidePoint } from './welink-side-point'
import { COPY } from './welink-commands'
import { conversationTitle, messageBody } from './welink-chat-routing'

// A side question never waits behind its parent and never becomes the next chat target.
export async function askSide(
  turn: ChatTurn,
  question: string,
  deps: WelinkBotDriverDeps,
  gate: {
    available: boolean
    acquire: () => Promise<() => void>
    current: () => boolean
    reply: (text: string) => void
    follow: (send: BotRunSend, finish: () => void) => void
  }
): Promise<void> {
  const { toolSessionId, sender, mode, groupId } = turn
  const { reply } = gate
  const log = (step: string) => gatewayEvent('side', { request: turn.request, step })
  log('entered')
  if (!question || question.includes('/:um_begin{')) {
    log('invalid')
    return reply('请发送 /btw 问题，插问仅支持文字。')
  }
  const parent = () => deps.conversations.sessionFor(toolSessionId, sender, mode)
  const sessionId = parent()
  const host = deps.sessionHost()
  if (!sessionId) {
    log('no_parent')
    return reply('请先在当前会话完成一轮对话，再使用 /btw。')
  }
  if (!host || deps.getBot()?.paused) {
    log('unavailable')
    return reply(COPY.unavailable)
  }
  if (!gate.available) {
    log('busy')
    return reply('请求已满，请稍后再插问。')
  }
  let finish: (() => void) | undefined
  const bot = deps.getBot()
  if (!bot) {
    return reply(COPY.unavailable)
  }
  const current = () =>
    gate.current() &&
    deps.getBot()?.paused === false &&
    deps.conversations.get(toolSessionId)?.groupId === groupId &&
    parent() === sessionId
  try {
    finish = await gate.acquire()
    const throughItemId = await sidePoint(host, sessionId)
    if (!throughItemId || !current()) {
      log(throughItemId ? 'stale' : 'no_answer')
      finish()
      return reply('当前会话没有可用于插问的已完成回答，请完成一轮对话后重试。')
    }
    log('forking')
    const send = await deps.sessions.startConversation(bot, {
      forkFrom: { sessionId, throughItemId },
      beforeDelivery: current,
      text: messageBody(turn, question),
      title: `${conversationTitle(groupId, mode.parallel ? sender : '')} · 插问`,
      actsFor: { actsFor: [...OWNER_ACTS_FOR] }
    })
    log('started')
    gate.follow(send, finish)
  } catch {
    log('failed')
    finish?.()
    reply('无法启动插问，请确认当前模型支持分叉且会话未重置。')
  }
}
