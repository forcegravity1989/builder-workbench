import type { Bot } from '../../../shared/bot-types'
import { OWNER_ACTS_FOR } from '../../../shared/bots/bot-acts-for'
import type { WelinkBotDriverDeps } from './welink-driver-deps'
import type { ChatTurn } from './welink-chat-routing'
import type { BotRunSend } from '../bot-run-turn-watch'
import { conversationTitle } from './welink-chat-routing'
export class TopicDelivery {
  constructor(
    private readonly deps: WelinkBotDriverDeps,
    private readonly mainSends: Map<BotRunSend, ChatTurn>,
    private readonly activeBot: () => Bot,
    private readonly currentTarget: (turn: ChatTurn) => boolean
  ) {}
  readonly waiting = new Set<ChatTurn>()

  reserve(turn: ChatTurn) {
    const { toolSessionId, sender } = turn
    // Reserve a reset for this message now. A later /new belongs to the next message.
    const entry = this.deps.conversations.get(toolSessionId)
    if (entry?.fresh?.includes(sender)) {
      this.deps.conversations.put({ ...entry, fresh: entry.fresh.filter((s) => s !== sender) })
    }
    this.waiting.add(turn)
  }

  associate(turn: ChatTurn, sessionId: string, waited = false) {
    const { toolSessionId, sender, mode } = turn
    if (turn.route?.superseded) {
      return
    }
    // Slot waiters leave in FIFO order. Only an immediate delivery can overtake them.
    if (turn.route && !waited) {
      for (const older of this.waiting) {
        if (
          older.toolSessionId === toolSessionId &&
          older.mode.epoch === mode.epoch &&
          older.sender === sender &&
          older.route
        ) {
          older.route.superseded = true
        }
      }
    }
    this.deps.conversations.setOrcaSession(toolSessionId, sender, mode, sessionId)
  }

  invalidate(source: ChatTurn, sessionId: string) {
    for (const turn of this.waiting) {
      if (
        turn.toolSessionId === source.toolSessionId &&
        turn.mode.epoch === source.mode.epoch &&
        turn.route?.topic?.sessionId === sessionId
      ) {
        this.waiting.delete(turn)
      }
    }
  }

  current(turn: ChatTurn) {
    const topic = turn.route?.topic
    return (
      topic &&
      this.deps.conversations
        .get(turn.toolSessionId)
        ?.topics?.find((t) => t.sessionId === topic.sessionId)
    )
  }

  opener(turn: ChatTurn) {
    const id = turn.route?.topic?.sessionId
    if (!id || !this.deps.turnRunning(id)) {
      return
    }
    for (const [send, source] of this.mainSends) {
      if (
        send.sessionId === id &&
        source.toolSessionId === turn.toolSessionId &&
        source.groupId === turn.groupId &&
        source.mode.epoch === turn.mode.epoch &&
        source.welinkSessionId === turn.welinkSessionId
      ) {
        return send
      }
    }
    return undefined
  }

  async sendMessage(turn: ChatTurn, text: string): Promise<BotRunSend> {
    const { toolSessionId, sender, groupId, mode } = turn
    const bot = this.activeBot()
    const sessionId = turn.route
      ? turn.route.topic?.sessionId
      : this.deps.conversations.sessionFor(toolSessionId, sender, mode)
    if (sessionId) {
      try {
        const opener = turn.route?.delivery === 'steer' ? this.opener(turn) : undefined
        return await this.deps.sessions.sendToSession(
          bot,
          sessionId,
          text,
          opener
            ? {
                steer: true,
                admitted: (send) => {
                  if (send.sessionId === opener.sessionId) {
                    opener.supplements ??= new Map()
                    opener.supplements.set(send.clientMessageId, send.fingerprint)
                  }
                }
              }
            : undefined,
          () => {
            if (!this.currentTarget(turn)) {
              throw new Error('群聊设置已改变。')
            }
            this.activeBot()
          }
        )
      } catch (error) {
        // Only a confirmed deletion warrants replacing a mapped conversation.
        const host = this.deps.sessionHost()
        if (!host || host.deps.store.getConversation(sessionId)) {
          throw error
        }
      }
    }
    return this.deps.sessions.startConversation(this.activeBot(), {
      beforeDelivery: () => {
        const latest = this.deps.getBot()
        return this.currentTarget(turn) && !!latest && !latest.paused
      },
      text,
      title: conversationTitle(groupId, mode.parallel ? sender : ''),
      actsFor: {
        // The owner: a WeLink message is content, whoever in the group sent it.
        actsFor: [...OWNER_ACTS_FOR]
      }
    })
  }
}
