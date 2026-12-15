// Turns WeLink invokes into turns of the bot's own Orca sessions: a chat message goes to the
// conversation's session (starting one when needed), the turn's aggregated answer goes back as one
// WeLink reply, and the group's slash commands map onto the bot's native session semantics.
import type { Bot } from '../../../shared/bot-types'
import { OWNER_ACTS_FOR } from '../../../shared/bots/bot-acts-for'
import type { BotAutomationSessions } from '../../automations/bot-automation-launch'
import type { BotRunSend, BotTurnWatch } from '../bot-run-turn-watch'
import { peekRunTurn } from '../bot-run-turn-watch'
import type { StructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-host'
import type { WelinkConversationStore } from './welink-conversation-map'
import type { WelinkGatewayConnection, WelinkInvoke } from './welink-gateway-connection'
import { buildReplyFrames, buildSessionCreatedMessage } from './welink-protocol'

const ASK_FALLBACK_POLL_MS = 2_000

const COPY = {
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
  ].join('\n')
}

export type WelinkBotDriverDeps = {
  getBot: () => Bot | undefined
  connection: Pick<WelinkGatewayConnection, 'send' | 'currentStatus'>
  conversations: WelinkConversationStore
  sessions: Pick<BotAutomationSessions, 'startConversation' | 'sendToSession'>
  watchTurns: () => Promise<BotTurnWatch>
  sessionHost: () => StructuredAgentSessionHost | null
  stopTurn: (sessionId: string) => Promise<boolean>
  turnRunning: (sessionId: string) => boolean
}

export class WelinkBotDriver {
  /** Ask-fallback timers still polling, so dispose() can stop them instead of leaking a 2s interval. */
  private readonly watches = new Set<BotTurnWatch>()
  private readonly inFlightTimers = new Set<NodeJS.Timeout>()
  /** One conversation's sends go in order: two first messages must not each open a session. */
  private readonly tails = new Map<string, Promise<unknown>>()
  private disposed = false

  constructor(private readonly deps: WelinkBotDriverDeps) {}

  /** Run a conversation's work after whatever it already owes, so its sends stay in order. */
  private enqueue<T>(key: string, task: () => Promise<T>): Promise<T> {
    const previous = this.tails.get(key) ?? Promise.resolve()
    const result = previous.then(task, task)
    const tail = result.then(
      () => undefined,
      () => undefined
    )
    this.tails.set(key, tail)
    void tail.then(() => {
      if (this.tails.get(key) === tail) {
        this.tails.delete(key)
      }
    })
    return result
  }

  async handleInvoke(invoke: WelinkInvoke): Promise<void> {
    if (this.disposed) {
      return
    }
    // Permission and question cards are not mapped in v1; the ask fallback stops such turns.
    if (invoke.action === 'create_session') {
      this.handleCreateSession(invoke)
    } else if (invoke.action === 'chat') {
      await this.handleChat(invoke)
    }
  }

  private handleCreateSession(invoke: WelinkInvoke): void {
    const welinkSessionId = invoke.welinkSessionId ?? ''
    const toolSessionId = `ses_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 11)}`
    const now = Date.now()
    this.deps.conversations.put({
      toolSessionId,
      welinkSessionId,
      groupId: null,
      orcaSessionId: null,
      createdAt: now,
      lastUsedAt: now
    })
    this.deps.connection.send(buildSessionCreatedMessage(welinkSessionId, toolSessionId))
  }

  private async handleChat(invoke: WelinkInvoke): Promise<void> {
    const payload = (invoke.payload ?? {}) as Record<string, unknown>
    const toolSessionId = typeof payload.toolSessionId === 'string' ? payload.toolSessionId : ''
    const text = typeof payload.text === 'string' ? payload.text.trim() : ''
    if (!toolSessionId || !text) {
      return
    }
    const groupId =
      typeof payload.imGroupId === 'string' && payload.imGroupId ? payload.imGroupId : null
    const sender = typeof payload.sendUserAccount === 'string' ? payload.sendUserAccount : ''
    const welinkSessionId = invoke.welinkSessionId ?? toolSessionId
    // One conversation's messages go in order, so two arriving together cannot each open a session.
    await this.enqueue(toolSessionId, () =>
      this.processChat({ toolSessionId, welinkSessionId, groupId, sender, text })
    )
  }

  private async processChat(input: {
    toolSessionId: string
    welinkSessionId: string
    groupId: string | null
    sender: string
    text: string
  }): Promise<void> {
    if (this.disposed) {
      return
    }
    const { toolSessionId, welinkSessionId, groupId, sender, text } = input
    if (!this.deps.getBot()) {
      this.pushText(toolSessionId, COPY.unavailable)
      return
    }
    const entry = this.deps.conversations.get(toolSessionId)
    if (!entry) {
      // A conversation this gateway never named (a gateway-side reset): adopt it.
      const now = Date.now()
      this.deps.conversations.put({
        toolSessionId,
        welinkSessionId,
        groupId,
        chatReceived: true,
        orcaSessionId: null,
        createdAt: now,
        lastUsedAt: now
      })
    } else if (entry.groupId !== groupId || !entry.chatReceived) {
      this.deps.conversations.put({ ...entry, groupId, chatReceived: true, lastUsedAt: Date.now() })
    } else {
      this.deps.conversations.touch(toolSessionId)
    }

    // WeLink 图片标记 /:um_begin{...}/:um_end 属于聊天内容。
    if (text.startsWith('/') && !text.startsWith('/:um_begin{')) {
      await this.routeCommand(toolSessionId, text)
      return
    }

    const current = this.deps.conversations.get(toolSessionId)
    if (current?.orcaSessionId && this.deps.turnRunning(current.orcaSessionId)) {
      this.pushText(toolSessionId, COPY.queued)
    }

    // The group context the skills read (groupId for history/push, sender for attribution):
    // startConversation has no per-message system prompt, so the source rides on the text.
    const sourceLine = groupId
      ? `[WeLink 群 groupId=${groupId}${sender ? ` sender=${sender}` : ''}]`
      : `[WeLink 私聊${sender ? ` sender=${sender}` : ''}]`

    let send: BotRunSend
    try {
      send = await this.sendMessage(toolSessionId, `${sourceLine}\n${text}`, groupId)
    } catch (error) {
      this.pushText(toolSessionId, `${COPY.failedPrefix}${errorMessage(error)}`)
      return
    }
    if (this.disposed) {
      return
    }
    this.deps.conversations.setOrcaSession(toolSessionId, send.sessionId)
    void this.followTurn(toolSessionId, send)
  }

  private activeBot(): Bot {
    const bot = this.deps.getBot()
    if (!bot || this.disposed) {
      throw new Error(COPY.unavailable)
    }
    if (bot.paused) {
      throw new Error('机器人已暂停，请在 Monica 恢复后重试。')
    }
    return bot
  }

  private async sendMessage(
    toolSessionId: string,
    text: string,
    groupId: string | null
  ): Promise<BotRunSend> {
    const bot = this.activeBot()
    const entry = this.deps.conversations.get(toolSessionId)
    if (entry?.orcaSessionId) {
      try {
        return await this.deps.sessions.sendToSession(
          bot,
          entry.orcaSessionId,
          text,
          undefined,
          () => {
            this.activeBot()
          }
        )
      } catch (error) {
        // Only a confirmed deletion warrants replacing a mapped conversation.
        const host = this.deps.sessionHost()
        if (!host || host.deps.store.getConversation(entry.orcaSessionId)) {
          throw error
        }
      }
    }
    return this.deps.sessions.startConversation(this.activeBot(), {
      beforeDelivery: () => {
        const latest = this.deps.getBot()
        return !this.disposed && !!latest && !latest.paused
      },
      text,
      title: groupId ? `WeLink 群 ${groupId.slice(-8)}` : 'WeLink 私聊',
      actsFor: {
        // The owner: a WeLink message is content, whoever in the group sent it.
        actsFor: [...OWNER_ACTS_FOR]
      }
    })
  }

  /** The turn's aggregated end, posted back as one WeLink reply; a turn stuck on an interactive
   * ask is stopped instead, since the group can't answer it. */
  private async followTurn(toolSessionId: string, send: BotRunSend): Promise<void> {
    let settled = false
    let stoppedForAsk = false
    const askFallback = setInterval(() => {
      if (settled || stoppedForAsk || this.disposed) {
        return
      }
      const host = this.deps.sessionHost()
      if (!host) {
        return
      }
      void peekRunTurn(host, send)
        .then(async ({ end, asking }) => {
          if (!asking || end || settled || stoppedForAsk || this.disposed) {
            return
          }
          stoppedForAsk = true
          const accepted = await this.deps.stopTurn(send.sessionId).catch(() => false)
          this.pushText(toolSessionId, accepted ? COPY.askStopped : COPY.cancelFailed)
        })
        .catch(() => {})
    }, ASK_FALLBACK_POLL_MS)
    this.inFlightTimers.add(askFallback)

    // A watch is single-use: its next() ends by disposing the subscription the watch shares, and its
    // one wake slot serves one wait. Every turn makes its own, as every other caller does.
    let watch: BotTurnWatch | null = null
    try {
      watch = await this.deps.watchTurns()
      if (this.disposed) {
        return
      }
      this.watches.add(watch)
      const end = await watch.next(send)
      settled = true
      if (stoppedForAsk || this.disposed) {
        return
      }
      if ('unavailable' in end) {
        // 'shared': its prompt went in a turn another send owns, which posts that turn's answer.
        // 'removed'/'edited': the queued card changed before it ran; nothing to report.
        if (
          end.unavailable !== 'shared' &&
          end.unavailable !== 'removed' &&
          end.unavailable !== 'edited'
        ) {
          this.pushText(toolSessionId, COPY.unreadable)
        }
        return
      }
      if (end.outcome === 'success') {
        this.pushText(toolSessionId, end.message.trim() || COPY.emptyText)
      } else {
        const reason = end.error?.trim() || COPY.unreadable
        this.pushText(toolSessionId, `${COPY.failedPrefix}${reason}`)
      }
    } catch (error) {
      settled = true
      if (!stoppedForAsk && !this.disposed) {
        this.pushText(toolSessionId, `${COPY.failedPrefix}${errorMessage(error)}`)
      }
    } finally {
      clearInterval(askFallback)
      this.inFlightTimers.delete(askFallback)
      if (watch) {
        this.watches.delete(watch)
        watch.dispose()
      }
    }
  }

  private async routeCommand(toolSessionId: string, text: string): Promise<void> {
    const space = text.indexOf(' ')
    const command = (space === -1 ? text : text.slice(0, space)).toLowerCase()
    const entry = this.deps.conversations.get(toolSessionId)
    const sessionId = entry?.orcaSessionId ?? null
    switch (command) {
      case '/help':
        this.pushText(toolSessionId, COPY.help)
        return
      case '/new':
      case '/clear':
        if (sessionId && this.deps.turnRunning(sessionId)) {
          this.pushText(toolSessionId, COPY.cancelBlocked)
          return
        }
        this.deps.conversations.resetOrcaSession(toolSessionId)
        this.pushText(toolSessionId, COPY.newConversation)
        return
      case '/cancel':
        if (sessionId && this.deps.turnRunning(sessionId)) {
          const accepted = await this.deps.stopTurn(sessionId).catch(() => false)
          this.pushText(toolSessionId, accepted ? COPY.cancelled : COPY.cancelFailed)
        } else {
          this.pushText(toolSessionId, COPY.nothingRunning)
        }
        return
      case '/status': {
        const status = this.deps.connection.currentStatus
        const connection =
          status.state === 'open'
            ? '网关已连接'
            : status.state === 'connecting'
              ? '网关连接中'
              : status.state === 'unconfigured'
                ? '未配置凭据'
                : `网关未连接${status.reason ? `（${status.reason}）` : ''}`
        const session = sessionId
          ? this.deps.turnRunning(sessionId)
            ? '会话在途执行中'
            : '会话空闲'
          : '尚无会话（下一条消息开始）'
        this.pushText(toolSessionId, `${connection}\n${session}`)
        return
      }
      default:
        this.pushText(toolSessionId, `未知命令 ${command}\n${COPY.help}`)
    }
  }

  push(groupId: string | null, text: string): string | null {
    const bot = this.deps.getBot()
    if (!bot || bot.paused || this.disposed) {
      return 'ASSISTANT_UNAVAILABLE'
    }
    if (this.deps.connection.currentStatus.state !== 'open') {
      return 'ASSISTANT_NOT_CONNECTED'
    }
    const targets = this.deps.conversations.pushTargets(groupId)
    if (!targets.length) {
      return 'SESSION_NOT_FOUND'
    }
    if (targets.length > 1) {
      return 'SESSION_AMBIGUOUS'
    }
    return this.pushText(targets[0].toolSessionId, text) ? null : 'SEND_FAILED'
  }

  private pushText(toolSessionId: string, text: string): boolean {
    return (
      !this.disposed &&
      buildReplyFrames(toolSessionId, text).every((frame) => this.deps.connection.send(frame))
    )
  }

  /** The bot went away: stop polling for its in-flight turns, and never post to its group again. */
  dispose(): void {
    this.disposed = true
    for (const timer of this.inFlightTimers) {
      clearInterval(timer)
    }
    this.inFlightTimers.clear()
    for (const watch of this.watches) {
      watch.dispose()
    }
    this.watches.clear()
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
