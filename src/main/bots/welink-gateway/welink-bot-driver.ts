// Turns WeLink invokes into turns of the bot's own Orca sessions. Serial mode sends the whole
// conversation to one session, as it always did. Parallel mode gives each sender their own session,
// so their questions run at once and stay out of each other's context; the turn's aggregated answer
// goes back as one WeLink reply naming that sender, and the group's slash commands map onto the
// native session semantics for the sender who typed them.
import type { Bot } from '../../../shared/bot-types'
import { OWNER_ACTS_FOR } from '../../../shared/bots/bot-acts-for'
import { PrioritySemaphore } from '../../../shared/concurrency/priority-semaphore'
import type { BotAutomationSessions } from '../../automations/bot-automation-launch'
import type { BotRunSend, BotTurnWatch } from '../bot-run-turn-watch'
import { peekRunTurn } from '../bot-run-turn-watch'
import type { StructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-host'
import type { WelinkConversationStore } from './welink-conversation-map'
import type { WelinkGatewayConnection, WelinkInvoke } from './welink-gateway-connection'
import { buildReplyFrames, buildSessionCreatedMessage } from './welink-protocol'

const ASK_FALLBACK_POLL_MS = 2_000

/** Requests in flight at once for one bot in parallel mode, its groups and direct chats sharing the
 *  gate, a slot held from admission until the turn ends. Beyond it senders wait and are told so.
 *  Serial mode has no gate of its own: one session, and Orca owns its queue. */
export const BOT_TURN_CONCURRENCY = 4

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

type ChatInput = {
  toolSessionId: string
  welinkSessionId: string
  groupId: string | null
  sender: string
  text: string
  parallel: boolean
}

/** One sender's questions within one conversation, so two of theirs cannot each open a session.
 *  Commands ride their own lane: a question waiting for a free slot must not hold up the very cancel
 *  that would free one. Serial mode keeps the whole conversation in one lane, commands included. */
function senderKey(toolSessionId: string, sender: string, command: boolean): string {
  return JSON.stringify([toolSessionId, sender, command ? 'command' : 'chat'])
}

export class WelinkBotDriver {
  /** Ask-fallback timers still polling, so dispose() can stop them instead of leaking a 2s interval. */
  private readonly watches = new Set<BotTurnWatch>()
  private readonly inFlightTimers = new Set<NodeJS.Timeout>()
  /** Sends go in order within a lane: two first messages must not each open a session. */
  private readonly tails = new Map<string, Promise<unknown>>()
  private readonly slots = new PrioritySemaphore(BOT_TURN_CONCURRENCY)
  /** Requests in the gate, running or waiting. Counted as each enters, before anything is awaited,
   *  so a burst arriving together still sees the gate full and says so instead of waiting silently. */
  private admitted = 0
  private readonly turnsAbort = new AbortController()
  private disposed = false

  constructor(private readonly deps: WelinkBotDriverDeps) {}

  /** Run a lane's work after whatever it already owes, so its sends stay in order. */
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
      parallel: this.deps.conversations.isParallel(),
      serialSessionId: null,
      senderSessions: {},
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
    const parallel = this.deps.conversations.isParallel()
    const command = text.startsWith('/')
    const key = parallel ? senderKey(toolSessionId, sender, command) : toolSessionId
    await this.enqueue(key, () =>
      this.processChat({ toolSessionId, welinkSessionId, groupId, sender, text, parallel })
    )
  }

  private async processChat(input: ChatInput): Promise<void> {
    if (this.disposed) {
      return
    }
    const { toolSessionId, welinkSessionId, groupId, sender, text, parallel } = input
    if (!this.deps.getBot()) {
      this.pushText(toolSessionId, sender, COPY.unavailable)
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
        parallel,
        serialSessionId: null,
        senderSessions: {},
        createdAt: now,
        lastUsedAt: now
      })
    } else if (entry.groupId !== groupId) {
      this.deps.conversations.put({ ...entry, groupId, lastUsedAt: Date.now() })
    } else {
      this.deps.conversations.touch(toolSessionId)
    }
    // A switch since the last message starts everyone over, in either direction.
    this.deps.conversations.useMode(toolSessionId, parallel)

    if (text.startsWith('/')) {
      await this.routeCommand(toolSessionId, sender, text, parallel)
      return
    }

    const own = this.deps.conversations.sessionFor(toolSessionId, sender, parallel)
    if (own && this.deps.turnRunning(own)) {
      this.pushText(toolSessionId, sender, COPY.queued)
    }

    if (!parallel) {
      // One session for the conversation: its queue is Orca's, and the notice above already said so.
      await this.runTurn(input, () => {})
      return
    }

    // Tell the group before waiting, not after: a silent wait reads as a dropped message. Counting
    // comes after the notice so a notice that throws cannot leave a request counted forever.
    const ahead = this.admitted
    if (ahead >= BOT_TURN_CONCURRENCY) {
      this.pushText(toolSessionId, sender, `已排队：前面还有 ${ahead} 个请求。`)
    }
    this.admitted++
    const finished = (): void => {
      this.admitted--
    }
    let release: () => void
    try {
      release = await this.slots.acquire(0, this.turnsAbort.signal)
    } catch {
      // dispose() cut the wait short; this bot posts to its group no more.
      finished()
      return
    }
    const turnDone = (): void => {
      finished()
      release()
    }
    if (this.disposed) {
      turnDone()
      return
    }
    await this.runTurn(input, turnDone)
  }

  /** Delivers one message and follows its turn; `turnDone` frees whatever admission held. */
  private async runTurn(input: ChatInput, turnDone: () => void): Promise<void> {
    const { toolSessionId, groupId, sender, text, parallel } = input
    // The group context the skills read (groupId for history/push, sender for attribution):
    // startConversation has no per-message system prompt, so the source rides on the text.
    const sourceLine = groupId
      ? `[WeLink 群 groupId=${groupId}${sender ? ` sender=${sender}` : ''}]`
      : `[WeLink 私聊${sender ? ` sender=${sender}` : ''}]`

    let send: BotRunSend
    try {
      send = await this.sendMessage(
        toolSessionId,
        sender,
        `${sourceLine}\n${text}`,
        groupId,
        parallel
      )
    } catch (error) {
      turnDone()
      this.pushText(toolSessionId, sender, `${COPY.failedPrefix}${errorMessage(error)}`)
      return
    }
    if (this.disposed) {
      turnDone()
      return
    }
    this.deps.conversations.setOrcaSession(toolSessionId, sender, parallel, send.sessionId)
    void this.followTurn(toolSessionId, sender, send, turnDone)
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
    sender: string,
    text: string,
    groupId: string | null,
    parallel: boolean
  ): Promise<BotRunSend> {
    const bot = this.activeBot()
    const sessionId = this.deps.conversations.sessionFor(toolSessionId, sender, parallel)
    if (sessionId) {
      try {
        return await this.deps.sessions.sendToSession(bot, sessionId, text, undefined, () => {
          this.activeBot()
        })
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
        return !this.disposed && !!latest && !latest.paused
      },
      text,
      title: conversationTitle(groupId, parallel ? sender : ''),
      actsFor: {
        // The owner: a WeLink message is content, whoever in the group sent it.
        actsFor: [...OWNER_ACTS_FOR]
      }
    })
  }

  /** The turn's aggregated end, posted back as one WeLink reply; a turn stuck on an interactive
   * ask is stopped instead, since the group can't answer it. */
  private async followTurn(
    toolSessionId: string,
    sender: string,
    send: BotRunSend,
    turnDone: () => void
  ): Promise<void> {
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
          this.pushText(toolSessionId, sender, accepted ? COPY.askStopped : COPY.cancelFailed)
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
          this.pushText(toolSessionId, sender, COPY.unreadable)
        }
        return
      }
      if (end.outcome === 'success') {
        this.pushText(toolSessionId, sender, end.message.trim() || COPY.emptyText)
      } else {
        const reason = end.error?.trim() || COPY.unreadable
        this.pushText(toolSessionId, sender, `${COPY.failedPrefix}${reason}`)
      }
    } catch (error) {
      settled = true
      if (!stoppedForAsk && !this.disposed) {
        this.pushText(toolSessionId, sender, `${COPY.failedPrefix}${errorMessage(error)}`)
      }
    } finally {
      clearInterval(askFallback)
      this.inFlightTimers.delete(askFallback)
      if (watch) {
        this.watches.delete(watch)
        watch.dispose()
      }
      turnDone()
    }
  }

  private async routeCommand(
    toolSessionId: string,
    sender: string,
    text: string,
    parallel: boolean
  ): Promise<void> {
    const space = text.indexOf(' ')
    const command = (space === -1 ? text : text.slice(0, space)).toLowerCase()
    const sessionId = this.deps.conversations.sessionFor(toolSessionId, sender, parallel)
    const help = parallel ? COPY.helpParallel : COPY.help
    switch (command) {
      case '/help':
        this.pushText(toolSessionId, sender, help)
        return
      case '/new':
      case '/clear': {
        if (sessionId && this.deps.turnRunning(sessionId)) {
          this.pushText(toolSessionId, sender, COPY.cancelBlocked)
          return
        }
        this.deps.conversations.resetOrcaSession(toolSessionId, sender, parallel)
        this.pushText(toolSessionId, sender, COPY.newConversation)
        return
      }
      case '/cancel': {
        if (sessionId && this.deps.turnRunning(sessionId)) {
          const accepted = await this.deps.stopTurn(sessionId).catch(() => false)
          this.pushText(toolSessionId, sender, accepted ? COPY.cancelled : COPY.cancelFailed)
        } else {
          this.pushText(toolSessionId, sender, COPY.nothingRunning)
        }
        return
      }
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
        if (!parallel) {
          const session = sessionId
            ? this.deps.turnRunning(sessionId)
              ? '会话在途执行中'
              : '会话空闲'
            : '尚无会话（下一条消息开始）'
          this.pushText(toolSessionId, sender, `${connection}\n${session}`)
          return
        }
        const session = sessionId
          ? this.deps.turnRunning(sessionId)
            ? '你的会话在途执行中'
            : '你的会话空闲'
          : '你尚无自己的会话'
        const waiting = this.slots.pendingCount
        const parallelLine = `群聊并行，在途请求 ${this.admitted - waiting}/${BOT_TURN_CONCURRENCY}${
          waiting ? `，排队 ${waiting} 个` : ''
        }`
        this.pushText(toolSessionId, sender, `${connection}\n${session}\n${parallelLine}`)
        return
      }
      default:
        this.pushText(toolSessionId, sender, `未知命令 ${command}\n${help}`)
    }
  }

  /** In parallel mode every reply names its sender: the group is one stream carrying several
   *  conversations. Serial mode is one conversation, and replies read as they always did. */
  private pushText(toolSessionId: string, sender: string, text: string): void {
    if (this.disposed) {
      return
    }
    const named = sender && this.deps.conversations.isParallel()
    const body = named ? `@${sender} ${text}` : text
    for (const frame of buildReplyFrames(toolSessionId, body)) {
      this.deps.connection.send(frame)
    }
  }

  /** The bot went away: stop polling for its in-flight turns, and never post to its group again. */
  dispose(): void {
    this.disposed = true
    this.turnsAbort.abort()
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

/** In parallel mode, names the sender so the bot's Chats panel tells the group's conversations apart. */
function conversationTitle(groupId: string | null, sender: string): string {
  const place = groupId ? `WeLink 群 ${groupId.slice(-8)}` : 'WeLink 私聊'
  return sender ? `${place} · ${sender}` : place
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
