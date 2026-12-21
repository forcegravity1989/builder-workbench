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
import type { WelinkGroupMode } from './welink-group-mode'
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
}

/** A message and the mode it starts in: routing, session titles
 *  and reply naming then agree for the whole turn, even if the owner switches while it runs. */
type ChatTurn = ChatInput & { mode: WelinkGroupMode }

function isCommand(text: string): boolean {
  // WeLink image markers are chat content.
  return text.startsWith('/') && !text.startsWith('/:um_begin{')
}

/** One sender's questions within one conversation, so two of theirs cannot each open a session.
 *  Commands ride their own lane: a question waiting for a free slot must not hold up the very cancel
 *  that would free one. Serial mode keeps the whole conversation in one lane, commands included. */
function laneKey(input: ChatInput, mode: WelinkGroupMode, command: boolean): string {
  return JSON.stringify(
    mode.parallel
      ? [input.toolSessionId, mode.epoch, input.sender, command ? 'command' : 'chat']
      : [input.toolSessionId, mode.epoch]
  )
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
  /** A sender's first session still being created, and whether /new asked to discard it. Commands
   *  ride their own lane, so a reset can arrive before there is a session to reset. */
  private readonly starting = new Map<string, boolean>()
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
    const mode = this.deps.conversations.mode()
    this.deps.conversations.put({
      toolSessionId,
      welinkSessionId,
      groupId: null,
      chatReceived: false,
      parallel: mode.parallel,
      modeEpoch: mode.epoch,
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
    await this.enqueueChat({ toolSessionId, welinkSessionId, groupId, sender, text })
  }

  private enqueueChat(input: ChatInput, queueNoticeSent = false): Promise<void> {
    const mode = this.deps.conversations.mode()
    const key = laneKey(input, mode, isCommand(input.text))
    return this.enqueue(key, () => {
      // A switch while waiting changes the lane as well as the mapping. Join the new lane so two
      // messages in the same mode cannot create separate sessions for the same conversation.
      if (!this.modeIsCurrent(mode)) {
        return this.enqueueChat(input, queueNoticeSent)
      }
      return this.processChat({ ...input, mode }, queueNoticeSent)
    })
  }

  private modeIsCurrent(mode: WelinkGroupMode): boolean {
    const current = this.deps.conversations.mode()
    return current.epoch === mode.epoch && current.parallel === mode.parallel
  }

  private async processChat(turn: ChatTurn, queueNoticeSent: boolean): Promise<void> {
    if (this.disposed) {
      return
    }
    const { toolSessionId, welinkSessionId, groupId, sender, text, mode } = turn
    const { parallel } = mode
    if (!this.deps.getBot()) {
      this.pushText(turn, COPY.unavailable)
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
        parallel,
        modeEpoch: mode.epoch,
        serialSessionId: null,
        senderSessions: {},
        createdAt: now,
        lastUsedAt: now
      })
    } else if (entry.groupId !== groupId || !entry.chatReceived) {
      this.deps.conversations.put({ ...entry, groupId, chatReceived: true, lastUsedAt: Date.now() })
    } else {
      this.deps.conversations.touch(toolSessionId)
    }
    // A switch since the last message starts everyone over, in either direction.
    this.deps.conversations.useMode(toolSessionId, mode)

    if (isCommand(text)) {
      await this.routeCommand(turn, text)
      return
    }

    // One notice per message: a full gate already tells the sender they wait, and saying it twice
    // reads as two separate queues.
    const gateFull = parallel && this.admitted >= BOT_TURN_CONCURRENCY
    const own = this.deps.conversations.sessionFor(toolSessionId, sender, mode)
    if (!queueNoticeSent && own && this.deps.turnRunning(own) && !gateFull) {
      this.pushText(turn, COPY.queued)
      queueNoticeSent = true
    }

    if (!parallel) {
      // One session for the conversation: its queue is Orca's, and the notice above already said so.
      await this.runTurn(turn, () => {})
      return
    }

    // Tell the group before waiting, not after: a silent wait reads as a dropped message. Counting
    // comes after the notice so a notice that throws cannot leave a request counted forever.
    if (gateFull && !queueNoticeSent) {
      this.pushText(turn, `已排队：前面还有 ${this.admitted} 个请求。`)
      queueNoticeSent = true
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
    if (!this.modeIsCurrent(mode)) {
      turnDone()
      return this.enqueueChat(turn, queueNoticeSent)
    }
    await this.runTurn(turn, turnDone)
  }

  /** Delivers one message and follows its turn; `turnDone` frees whatever admission held. */
  private async runTurn(turn: ChatTurn, turnDone: () => void): Promise<void> {
    const { toolSessionId, groupId, sender, text, mode } = turn
    // The group context the skills read (groupId for history/push, sender for attribution):
    // startConversation has no per-message system prompt, so the source rides on the text.
    const sourceLine = groupId
      ? `[WeLink 群 groupId=${groupId}${sender ? ` sender=${sender}` : ''}]`
      : `[WeLink 私聊${sender ? ` sender=${sender}` : ''}]`

    let send: BotRunSend
    // Creating a first session takes time, and /new rides its own lane: remember this one is on its
    // way, so a reset typed meanwhile is not undone by the session that was already being made.
    const lane = laneKey(turn, mode, false)
    if (mode.parallel) {
      this.starting.set(lane, false)
    }
    try {
      send = await this.sendMessage(turn, `${sourceLine}\n${text}`)
    } catch (error) {
      this.starting.delete(lane)
      turnDone()
      this.pushText(turn, `${COPY.failedPrefix}${errorMessage(error)}`)
      return
    }
    const discard = this.starting.get(lane) === true
    this.starting.delete(lane)
    if (this.disposed) {
      turnDone()
      return
    }
    if (!discard) {
      this.deps.conversations.setOrcaSession(toolSessionId, sender, mode, send.sessionId)
    }
    void this.followTurn(turn, send, turnDone)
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

  private async sendMessage(turn: ChatTurn, text: string): Promise<BotRunSend> {
    const { toolSessionId, sender, groupId, mode } = turn
    const bot = this.activeBot()
    const sessionId = this.deps.conversations.sessionFor(toolSessionId, sender, mode)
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
      title: conversationTitle(groupId, mode.parallel ? sender : ''),
      actsFor: {
        // The owner: a WeLink message is content, whoever in the group sent it.
        actsFor: [...OWNER_ACTS_FOR]
      }
    })
  }

  /** The turn's aggregated end, posted back as one WeLink reply; a turn stuck on an interactive
   * ask is stopped instead, since the group can't answer it. */
  private async followTurn(turn: ChatTurn, send: BotRunSend, turnDone: () => void): Promise<void> {
    let settled = false
    let stoppedForAsk = false
    let askFallback: NodeJS.Timeout | undefined
    let pollDelay = ASK_FALLBACK_POLL_MS
    const scheduleAskFallback = () => {
      if (settled || stoppedForAsk || this.disposed) {
        return
      }
      const timer = setTimeout(() => {
        this.inFlightTimers.delete(timer)
        askFallback = undefined
        void pollForAsk().finally(scheduleAskFallback)
      }, pollDelay)
      askFallback = timer
      this.inFlightTimers.add(timer)
    }
    const pollForAsk = async () => {
      const host = this.deps.sessionHost()
      if (!host) {
        pollDelay = Math.min(pollDelay * 2, ASK_FALLBACK_POLL_MS * 8)
        return
      }
      try {
        const { end, asking } = await peekRunTurn(host, send)
        pollDelay = ASK_FALLBACK_POLL_MS
        if (!asking || end || settled || stoppedForAsk || this.disposed) {
          return
        }
        stoppedForAsk = true
        const accepted = await this.deps.stopTurn(send.sessionId).catch(() => false)
        this.pushText(turn, accepted ? COPY.askStopped : COPY.cancelFailed)
      } catch {
        pollDelay = Math.min(pollDelay * 2, ASK_FALLBACK_POLL_MS * 8)
      }
    }
    scheduleAskFallback()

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
          this.pushText(turn, COPY.unreadable)
        }
        return
      }
      if (end.outcome === 'success') {
        this.pushText(turn, end.message.trim() || COPY.emptyText)
      } else {
        const reason = end.error?.trim() || COPY.unreadable
        this.pushText(turn, `${COPY.failedPrefix}${reason}`)
      }
    } catch (error) {
      settled = true
      if (!stoppedForAsk && !this.disposed) {
        this.pushText(turn, `${COPY.failedPrefix}${errorMessage(error)}`)
      }
    } finally {
      if (askFallback) {
        clearTimeout(askFallback)
        this.inFlightTimers.delete(askFallback)
      }
      if (watch) {
        this.watches.delete(watch)
        watch.dispose()
      }
      turnDone()
    }
  }

  private async routeCommand(turn: ChatTurn, text: string): Promise<void> {
    const { toolSessionId, sender, mode } = turn
    const { parallel } = mode
    const space = text.indexOf(' ')
    const command = (space === -1 ? text : text.slice(0, space)).toLowerCase()
    const sessionId = this.deps.conversations.sessionFor(toolSessionId, sender, mode)
    const help = parallel ? COPY.helpParallel : COPY.help
    switch (command) {
      case '/help':
        this.pushText(turn, help)
        return
      case '/new':
      case '/clear': {
        if (sessionId && this.deps.turnRunning(sessionId)) {
          this.pushText(turn, COPY.cancelBlocked)
          return
        }
        this.deps.conversations.resetOrcaSession(toolSessionId, sender, mode)
        // Their first session may still be being created: hold the reset until it lands, so the next
        // message really does start over instead of continuing the one already on its way.
        const lane = laneKey(turn, mode, false)
        if (this.starting.has(lane)) {
          this.starting.set(lane, true)
        }
        this.pushText(turn, COPY.newConversation)
        return
      }
      case '/cancel': {
        if (sessionId && this.deps.turnRunning(sessionId)) {
          const accepted = await this.deps.stopTurn(sessionId).catch(() => false)
          this.pushText(turn, accepted ? COPY.cancelled : COPY.cancelFailed)
        } else {
          this.pushText(turn, COPY.nothingRunning)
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
          this.pushText(turn, `${connection}\n${session}`)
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
        this.pushText(turn, `${connection}\n${session}\n${parallelLine}`)
        return
      }
      default:
        this.pushText(turn, `未知命令 ${command}\n${help}`)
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
    const target = this.deps.conversations.resolvePushTarget(groupId)
    if (typeof target === 'string') {
      return target
    }
    return this.sendText(target.toolSessionId, text) ? null : 'SEND_FAILED'
  }

  /** In a parallel group every reply names its sender: the group is one stream carrying several
   *  conversations. A direct chat has one human and serial mode one conversation, so their replies
   *  read as they always did. */
  private pushText(turn: ChatTurn, text: string): void {
    if (this.disposed) {
      return
    }
    const named = turn.sender && turn.mode.parallel && turn.groupId
    const body = named ? `@${turn.sender} ${text}` : text
    this.sendText(turn.toolSessionId, body)
  }

  private sendText(toolSessionId: string, text: string): boolean {
    return (
      !this.disposed &&
      buildReplyFrames(toolSessionId, text).every((frame) => this.deps.connection.send(frame))
    )
  }

  /** The bot went away: stop polling for its in-flight turns, and never post to its group again. */
  dispose(): void {
    this.disposed = true
    this.turnsAbort.abort()
    for (const timer of this.inFlightTimers) {
      clearTimeout(timer)
    }
    this.inFlightTimers.clear()
    for (const watch of this.watches) {
      watch.dispose()
    }
    this.watches.clear()
    this.starting.clear()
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
