import { followTurn } from './welink-follow-turn'
import { selectTopic, updateTopics } from './welink-topics'
// Turns WeLink invokes into turns of the bot's own Orca sessions. Serial mode sends the whole
// conversation to one session, as it always did. Parallel mode gives each sender their own session,
// so their questions run at once and stay out of each other's context; the turn's aggregated answer
// goes back as one WeLink reply naming that sender, and the group's slash commands map onto the
// native session semantics for the sender who typed them.
import { logChat, logRoute, nextGatewayEventId } from './welink-diagnostics'

import { parseNativeChatSideChatDraft } from '../../../shared/native-chat/input/commands/native-chat-side-chat-command'
import {
  messageBody,
  laneKey,
  matchesSideTarget,
  resolveChatRoute,
  type QueuedChat,
  type ChatInput,
  type ChatTurn
} from './welink-chat-routing'
import { askSide } from './welink-side-chat'
import { WelinkDelivery } from './welink-delivery'
import { COPY, commandText, independentCommand, isCommand, routeCommand } from './welink-commands'
import { accounts, context, readAttachments, releaseAttachments } from './welink-business'
import type { Bot } from '../../../shared/bot-types'
import { TopicDelivery } from './welink-topic-delivery'
import { PrioritySemaphore } from '../../../shared/concurrency/priority-semaphore'
import type { BotRunSend, BotTurnWatch } from '../bot-run-turn-watch'

import { groupAddress } from './welink-conversation-map'
import type { WelinkInvoke } from './welink-gateway-connection'
import type { WelinkGroupMode } from './welink-group-mode'
import { buildSessionCreatedMessage } from './welink-protocol'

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

  private readonly topics: TopicDelivery
  constructor(private readonly deps: WelinkBotDriverDeps) {
    this.topics = new TopicDelivery(
      deps,
      this.mainSends,
      () => this.activeBot(),
      (turn) => !this.disposed && this.currentTarget(turn)
    )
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
    const side = parseNativeChatSideChatDraft(input.text)
    const key = side
      ? `side:${laneKey(input, mode, false)}`
      : mode.smart && !independentCommand(input.text)
        ? JSON.stringify(['topics', input.toolSessionId, mode.epoch])
        : laneKey(input, mode, independentCommand(input.text))
    return this.enqueue(key, () => {
      // A switch while waiting changes the lane as well as the mapping. Join the new lane so two
      // messages in the same mode cannot create separate sessions for the same conversation.
      if (!this.modeIsCurrent(mode)) {
        return this.enqueueChat(input, queueNoticeSent)
      }
      return this.processChat({ ...input, mode, side }, queueNoticeSent)
    })
  }

  private modeIsCurrent(mode: WelinkGroupMode): boolean {
    const current = this.deps.conversations.mode()
    return (
      current.smart === mode.smart &&
      current.epoch === mode.epoch &&
      current.parallel === mode.parallel
    )
  }

  private async processChat(input: QueuedChat, queueNoticeSent: boolean): Promise<void> {
    if (this.disposed) {
      return
    }
    const entry = this.deps.conversations.get(input.toolSessionId)
    const { turn, rejected } = resolveChatRoute(input, entry)
    logRoute(turn, entry, rejected)
    if (rejected) {
      return
    }
    const { toolSessionId, welinkSessionId, groupId, sender, text, mode, side } = turn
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
        current: () =>
          !this.disposed &&
          this.modeIsCurrent(mode) &&
          matchesSideTarget(turn, this.deps.conversations.get(toolSessionId)),
        reply: (text) => this.pushText(turn, text),
        follow: (send, finish) =>
          void followTurn(
            {
              deps: this.deps,
              disposed: () => this.disposed,
              inFlightTimers: this.inFlightTimers,
              watches: this.watches,
              pushText: (t, message) => this.pushText(t, message),
              mainSends: this.mainSends
            },
            turn,
            send,
            finish,
            false
          )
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

    if (mode.smart && groupId) {
      const current = this.deps.conversations.get(toolSessionId)
      if (!current) {
        return
      }
      try {
        turn.route = await selectTopic(
          turn,
          current,
          this.activeBot(),
          (id) => this.deps.turnRunning(id),
          this.turnsAbort.signal,
          this.deps.generateRoute
        )
        this.activeBot()
      } catch {
        this.pushText(turn, '智能分流失败，消息未投递。请重试或发送 /new 后重新提问。')
        return
      }
      const latest = this.deps.conversations.get(toolSessionId)
      if (!latest || !this.currentTarget(turn)) {
        return
      }
      if (latest.fresh?.includes(sender)) {
        turn.route = { delivery: 'followup' }
      }
      const { topic, delivery } = turn.route
      if (topic && delivery === 'inject') {
        const pending = [topic.pending, messageBody(turn, text)].filter(Boolean).join('\n')
        if (!topic.pending && (latest.topics?.filter((t) => t.pending).length ?? 0) >= 11) {
          this.pushText(turn, '待补充的话题过多，未保存。请合并到下一条问题。')
          return
        }
        if (pending.length > 16384) {
          this.pushText(turn, '待补充的背景过长，未保存。请合并到下一条问题。')
          return
        }
        this.deps.conversations.put(updateTopics(latest, turn, topic.sessionId, pending))
        return
      }
      if (topic && delivery === 'steer' && this.topics.opener(turn)) {
        await this.runTurn(turn, () => {})
        return
      }
    }
    // One notice per message: a full gate already tells the sender they wait, and saying it twice
    // reads as two separate queues.
    const gateFull = parallel && this.admitted >= BOT_TURN_CONCURRENCY
    const own = turn.route
      ? turn.route.topic?.sessionId
      : this.deps.conversations.sessionFor(toolSessionId, sender, mode)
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
    // Waiting for a free execution slot must not block corrections to running topics.
    if (gateFull && turn.route) {
      // Reserve a reset for this message now. A later /new belongs to the next message.
      const entry = this.deps.conversations.get(toolSessionId)
      if (entry?.fresh?.includes(sender)) {
        this.deps.conversations.put({ ...entry, fresh: entry.fresh.filter((s) => s !== sender) })
      }
      void this.acquireSlot().then(
        (release) =>
          this.enqueue(JSON.stringify(['topics', toolSessionId, mode.epoch]), async () => {
            if (this.disposed || !this.currentTarget(turn)) {
              release()
              return
            }
            if (turn.route?.topic) {
              const selected = this.deps.conversations
                .get(toolSessionId)
                ?.topics?.find((t) => t.sessionId === turn.route?.topic?.sessionId)
              if (!selected) {
                release()
                this.pushText(turn, '话题已失效，请重新提问。')
                return
              }
              turn.route.topic = selected
            }
            await this.runTurn(turn, release, true)
          }),
        () => {}
      )
      return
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
      return this.enqueueChat(input, queueNoticeSent)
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
  private async runTurn(turn: ChatTurn, turnDone: () => void, waited = false): Promise<void> {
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
      if (!this.currentTarget(turn)) {
        throw new Error('群聊设置已改变，请重试。')
      }
      send = await this.topics.sendMessage(
        turn,
        [turn.route?.topic?.pending, messageBody(turn, body)].filter(Boolean).join('\n')
      )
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
    if (!discard && this.currentTarget(turn)) {
      const entry = this.deps.conversations.get(toolSessionId)
      const resetWhileWaiting = waited && entry?.fresh?.includes(sender)
      if (turn.route && entry) {
        const updated = updateTopics(entry, turn, send.sessionId)
        if (resetWhileWaiting) {
          updated.fresh = entry.fresh
        }
        this.deps.conversations.put(updated)
      }
      if (!resetWhileWaiting) {
        this.deps.conversations.setOrcaSession(toolSessionId, sender, mode, send.sessionId)
      }
    }
    this.mainSends.set(send, turn)
    void followTurn(
      {
        deps: this.deps,
        disposed: () => this.disposed,
        inFlightTimers: this.inFlightTimers,
        watches: this.watches,
        pushText: (t, message) => this.pushText(t, message),
        mainSends: this.mainSends
      },
      turn,
      send,
      finish,
      dirs.length > 0
    )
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

  private currentTarget(turn: ChatTurn): boolean {
    return (
      !turn.mode.smart ||
      (this.modeIsCurrent(turn.mode) &&
        matchesSideTarget(turn, this.deps.conversations.get(turn.toolSessionId)))
    )
  }

  private readonly delivery: WelinkDelivery
  push(groupId: string | null, text: string, atList?: string[], owner?: string) {
    return this.delivery.push(groupId, text, atList, owner)
  }

  /** In a parallel group every reply names its sender: the group is one stream carrying several
   *  conversations. A direct chat has one human and serial mode one conversation, so their replies
   *  read as they always did. */
  private pushText(turn: ChatTurn, text: string): void {
    const stale = () =>
      this.disposed ||
      (turn.mode.smart &&
        !matchesSideTarget(turn, this.deps.conversations.get(turn.toolSessionId))) ||
      (turn.side && !matchesSideTarget(turn, this.deps.conversations.get(turn.toolSessionId)))
    if (stale()) {
      return
    }
    if (turn.names) {
      // Keep replies ordered without making cancellation wait for a contact lookup.
      void this.enqueue(`reply:${laneKey(turn, turn.mode, isCommand(turn.text))}`, async () => {
        const names = await turn.names
        const bot = this.deps.getBot()
        if (
          stale() ||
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
