// Turns WeLink invokes into turns of the bot's own Orca sessions. Serial mode sends the whole
// conversation to one session, as it always did. Parallel mode gives each sender their own session,
// so their questions run at once and stay out of each other's context; the turn's aggregated answer
// goes back as one WeLink reply naming that sender, and the group's slash commands map onto the
// native session semantics for the sender who typed them.
import { logChat, logRoute, nextGatewayEventId } from './welink-diagnostics'
import { BOT_QUIET_MARKER } from '../../../shared/bot-quiet-result'
import { parseNativeChatSideChatDraft } from '../../../shared/native-chat/input/commands/native-chat-side-chat-command'
import {
  conversationTitle,
  messageBody,
  laneKey,
  type ChatInput,
  type ChatTurn
} from './welink-chat-routing'
import { askSide } from './welink-side-chat'
import { WelinkDelivery } from './welink-delivery'
import { COPY, commandText, independentCommand, isCommand, routeCommand } from './welink-commands'
import { accounts, context, readAttachments, releaseAttachments } from './welink-business'
import type { Bot } from '../../../shared/bot-types'
import { OWNER_ACTS_FOR } from '../../../shared/bots/bot-acts-for'
import { PrioritySemaphore } from '../../../shared/concurrency/priority-semaphore'
import type { BotRunSend, BotTurnWatch } from '../bot-run-turn-watch'
import { peekRunTurn } from '../bot-run-turn-watch'
import { groupAddress } from './welink-conversation-map'
import type { WelinkInvoke } from './welink-gateway-connection'
import type { WelinkGroupMode } from './welink-group-mode'
import { buildSessionCreatedMessage } from './welink-protocol'

const ASK_FALLBACK_POLL_MS = 2_000

/** Requests in flight at once for one bot in parallel mode, its groups and direct chats sharing the
 *  gate, a slot held from admission until the turn ends. Beyond it senders wait and are told so.
 *  Serial mode has no gate of its own: one session, and Orca owns its queue. */
export const BOT_TURN_CONCURRENCY = 4

import type { WelinkBotDriverDeps } from './welink-driver-deps'
export type { WelinkBotDriverDeps } from './welink-driver-deps'
export type { ChatTurn } from './welink-chat-routing'
export class WelinkBotDriver {
  /** Ask-fallback timers still polling, so dispose() can stop them instead of leaking a 2s interval. */
  private readonly watches = new Set<BotTurnWatch>()
  private readonly mainSends = new Map<BotRunSend, ChatTurn>()
  private readonly inFlightTimers = new Set<NodeJS.Timeout>()
  /** Sends go in order within a lane: two first messages must not each open a session. */
  private readonly tails = new Map<string, Promise<unknown>>()
  private readonly slots = new PrioritySemaphore(BOT_TURN_CONCURRENCY)
  /** Requests in the gate, running or waiting. Counted as each enters, before anything is awaited,
   *  so a burst arriving together still sees the gate full and says so instead of waiting silently. */
  private admitted = 0
  /** A main send is in progress before its session or journal is available to /btw.
   *  The flag remembers whether a parallel /new asked to discard the new binding. */
  private readonly starting = new Map<string, boolean>()
  private readonly turnsAbort = new AbortController()
  private disposed = false
  private readonly attachmentDirs = new Set<string[]>()

  constructor(private readonly deps: WelinkBotDriverDeps) {
    this.delivery = new WelinkDelivery(deps, this.turnsAbort.signal)
  }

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
    const groupId =
      typeof payload.imGroupId === 'string' && payload.imGroupId ? payload.imGroupId : null
    const text = commandText(
      typeof payload.text === 'string' ? payload.text.trim() : '',
      groupId ? this.deps.getBot()?.name : undefined,
      groupAddress(groupId).assistant
    )
    const request = nextGatewayEventId()
    logChat(request, !!toolSessionId, !!text, invoke.welinkSessionId != null)
    if (!toolSessionId || !text) {
      return
    }
    const sender = typeof payload.sendUserAccount === 'string' ? payload.sendUserAccount : ''
    await this.enqueueChat({
      request,
      traceId: invoke.traceId,
      toolSessionId,
      welinkSessionId: invoke.welinkSessionId,
      groupId,
      sender,
      text,
      business: context(payload.extParameters, groupId, text)
    })
  }

  private enqueueChat(input: ChatInput, queueNoticeSent = false): Promise<void> {
    const mode = this.deps.conversations.mode()
    const key = parseNativeChatSideChatDraft(input.text)
      ? `side:${laneKey(input, mode, false)}`
      : laneKey(input, mode, independentCommand(input.text))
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
    const { toolSessionId, groupId, sender, text, mode } = turn
    const initialBot = this.deps.getBot()
    turn.names = undefined
    if (
      initialBot &&
      !initialBot.paused &&
      mode.parallel &&
      groupId &&
      !sender.startsWith('dig_') &&
      accounts([sender])
    ) {
      turn.names = this.delivery.names(groupId, [sender])
    }
    const { parallel } = mode
    if (!initialBot) {
      this.pushText(turn, COPY.unavailable)
      return
    }
    const privateAccount = groupId === null ? sender.trim() || undefined : undefined
    const entry = this.deps.conversations.get(toolSessionId)
    const side = parseNativeChatSideChatDraft(text)
    // chat can omit the ID assigned at create_session. Resolve after dequeue.
    const welinkSessionId =
      turn.welinkSessionId ?? (groupId ? entry?.welinkSessionId : undefined) ?? toolSessionId
    const rejected =
      !!side &&
      !!entry?.chatReceived &&
      (entry.groupId !== groupId || entry.welinkSessionId !== welinkSessionId)
    logRoute(turn, entry, welinkSessionId, !!side, rejected)
    if (rejected) {
      return
    }
    const chat = { groupId, privateAccount, chatReceived: true }
    if (!entry) {
      // A conversation this gateway never named (a gateway-side reset): adopt it.
      const now = Date.now()
      this.deps.conversations.put({
        toolSessionId,
        welinkSessionId,
        ...chat,
        parallel,
        modeEpoch: mode.epoch,
        serialSessionId: null,
        senderSessions: {},
        createdAt: now,
        lastUsedAt: now
      })
    } else if (
      entry.privateAccount !== privateAccount ||
      entry.groupId !== groupId ||
      !entry.chatReceived
    ) {
      this.deps.conversations.put({ ...entry, ...chat, lastUsedAt: Date.now() })
    } else {
      this.deps.conversations.touch(toolSessionId)
    }
    // A switch since the last message starts everyone over, in either direction.
    this.deps.conversations.useMode(toolSessionId, mode)

    if (side) {
      await askSide(turn, side.question, this.deps, {
        mainSends: this.mainSends,
        starting: () => this.starting.has(laneKey(turn, mode, false)),
        available: this.admitted < BOT_TURN_CONCURRENCY,
        acquire: () => this.acquireSlot(),
        current: () => !this.disposed && this.modeIsCurrent(mode),
        reply: (text) => this.pushText(turn, text),
        follow: (send, finish) => void this.followTurn(turn, send, finish, false)
      })
      return
    }
    if (isCommand(text)) {
      await routeCommand(
        turn,
        this.deps,
        (message) => this.pushText(turn, message),
        () => {
          // A reset also discards a first session still being created.
          const lane = laneKey(turn, mode, false)
          if (this.starting.has(lane)) {
            this.starting.set(lane, true)
          }
        },
        this.admitted,
        this.slots.pendingCount,
        BOT_TURN_CONCURRENCY
      )
      return
    }

    // One notice per message: a full gate already tells the sender they wait, and saying it twice
    // reads as two separate queues.
    const gateFull = parallel && this.admitted >= BOT_TURN_CONCURRENCY
    const own = this.deps.conversations.sessionFor(toolSessionId, sender, mode)
    if (!queueNoticeSent && own && this.deps.turnRunning(own) && !gateFull) {
      this.pushText({ ...turn, traceId: undefined }, COPY.queued)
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
      this.pushText({ ...turn, traceId: undefined }, `已排队：前面还有 ${this.admitted} 个请求。`)
      queueNoticeSent = true
    }
    let turnDone: () => void
    try {
      turnDone = await this.acquireSlot()
    } catch {
      // dispose() cut the wait short; this bot posts to its group no more.
      return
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

  private async acquireSlot(): Promise<() => void> {
    this.admitted++
    try {
      const release = await this.slots.acquire(0, this.turnsAbort.signal)
      return () => {
        this.admitted--
        release()
      }
    } catch (error) {
      this.admitted--
      throw error
    }
  }

  /** Delivers one message and follows its turn; `turnDone` frees whatever admission held. */
  private async runTurn(turn: ChatTurn, turnDone: () => void): Promise<void> {
    const { toolSessionId, sender, text, mode } = turn
    const dirs: string[] = []
    this.attachmentDirs.add(dirs)
    const finish = () => {
      this.attachmentDirs.delete(dirs)
      releaseAttachments(dirs)
      turnDone()
    }
    let send: BotRunSend
    // Creating a first session takes time, and /new rides its own lane: remember this one is on its
    // way, so a reset typed meanwhile is not undone by the session that was already being made.
    const lane = laneKey(turn, mode, false)
    this.starting.set(lane, false)
    try {
      this.activeBot()
      const body = text.includes('/:um_begin{')
        ? await readAttachments(text, dirs, this.deps.download, () => this.activeBot())
        : text
      if (this.disposed) {
        this.starting.delete(lane)
        finish()
        return
      }
      send = await this.sendMessage(turn, messageBody(turn, body))
    } catch (error) {
      this.starting.delete(lane)
      finish()
      this.pushText(turn, `${COPY.failedPrefix}${errorMessage(error)}`)
      return
    }
    const discard = this.starting.get(lane) === true
    this.starting.delete(lane)
    if (this.disposed) {
      finish()
      return
    }
    if (!discard) {
      this.deps.conversations.setOrcaSession(toolSessionId, sender, mode, send.sessionId)
    }
    this.mainSends.set(send, turn)
    void this.followTurn(turn, send, finish, dirs.length > 0)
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
  private async followTurn(
    turn: ChatTurn,
    send: BotRunSend,
    turnDone: () => void,
    hasAttachments: boolean
  ): Promise<void> {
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
        // Keep files alive if the prompt joined another turn. Only its owner reports the result.
        if (hasAttachments && end.unavailable === 'shared') {
          try {
            const shared = await this.deps.watchTurns(true)
            try {
              this.watches.add(shared)
              if (!this.disposed) {
                await shared.next(send)
              }
            } finally {
              this.watches.delete(shared)
              shared.dispose()
            }
          } catch {
            // A lost watch still releases the temporary files without posting a second reply.
          }
          return
        }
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
        const message = end.message.trim()
        // Only the exact marker is silent: Chinese prose can follow it without a space.
        if (message !== BOT_QUIET_MARKER) {
          this.pushText(turn, message || COPY.emptyText)
        }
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
      this.mainSends.delete(send)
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

  private readonly delivery: WelinkDelivery
  push(groupId: string | null, text: string, atList?: string[], owner?: string) {
    return this.delivery.push(groupId, text, atList, owner)
  }

  /** In a parallel group every reply names its sender: the group is one stream carrying several
   *  conversations. A direct chat has one human and serial mode one conversation, so their replies
   *  read as they always did. */
  private pushText(turn: ChatTurn, text: string): void {
    if (this.disposed) {
      return
    }
    if (turn.names) {
      // Keep replies ordered without making cancellation wait for a contact lookup.
      void this.enqueue(`reply:${laneKey(turn, turn.mode, isCommand(turn.text))}`, async () => {
        const names = await turn.names
        const bot = this.deps.getBot()
        if (
          this.disposed ||
          !bot ||
          bot.paused ||
          this.deps.conversations.get(turn.toolSessionId)?.groupId !== turn.groupId
        ) {
          return
        }
        await this.delivery.postReply(turn, text, names)
      })
    } else {
      void this.delivery.postReply(turn, text)
    }
  }

  /** The bot went away: stop polling for its in-flight turns, and never post to its group again. */
  dispose(): void {
    this.disposed = true
    this.mainSends.clear()
    this.turnsAbort.abort()
    for (const dirs of this.attachmentDirs) {
      releaseAttachments(dirs)
    }
    this.attachmentDirs.clear()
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

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
