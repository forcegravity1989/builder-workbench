import type { ChatTurn } from './welink-chat-routing'
import type { BotRunSend, BotTurnWatch } from '../bot-run-turn-watch'
import type { WelinkBotDriverDeps } from './welink-driver-deps'
import { COPY } from './welink-commands'
import { BOT_QUIET_MARKER } from '../../../shared/bot-quiet-result'
import { peekRunTurn } from '../bot-run-turn-watch'
const ASK_FALLBACK_POLL_MS = 2_000
/** The turn's aggregated end, posted back as one WeLink reply; a turn stuck on an interactive
 * ask is stopped instead, since the group can't answer it. */
export async function followTurn(
  state: {
    deps: WelinkBotDriverDeps
    disposed: () => boolean
    inFlightTimers: Set<NodeJS.Timeout>
    watches: Set<BotTurnWatch>
    pushText: (turn: ChatTurn, text: string) => void
    mainSends: Map<BotRunSend, ChatTurn>
  },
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
    if (settled || stoppedForAsk || state.disposed()) {
      return
    }
    const timer = setTimeout(() => {
      state.inFlightTimers.delete(timer)
      askFallback = undefined
      void pollForAsk().finally(scheduleAskFallback)
    }, pollDelay)
    askFallback = timer
    state.inFlightTimers.add(timer)
  }
  const pollForAsk = async () => {
    const host = state.deps.sessionHost()
    if (!host) {
      pollDelay = Math.min(pollDelay * 2, ASK_FALLBACK_POLL_MS * 8)
      return
    }
    try {
      const { end, asking } = await peekRunTurn(host, send)
      pollDelay = ASK_FALLBACK_POLL_MS
      if (!asking || end || settled || stoppedForAsk || state.disposed()) {
        return
      }
      stoppedForAsk = true
      const accepted = await state.deps.stopTurn(send.sessionId).catch(() => false)
      state.pushText(turn, accepted ? COPY.askStopped : COPY.cancelFailed)
    } catch {
      pollDelay = Math.min(pollDelay * 2, ASK_FALLBACK_POLL_MS * 8)
    }
  }
  scheduleAskFallback()

  // A watch is single-use: its next() ends by disposing the subscription the watch shares, and its
  // one wake slot serves one wait. Every turn makes its own, as every other caller does.
  let watch: BotTurnWatch | null = null
  try {
    watch = await state.deps.watchTurns()
    if (state.disposed()) {
      return
    }
    state.watches.add(watch)
    const end = await watch.next(send)
    settled = true
    if (stoppedForAsk || state.disposed()) {
      return
    }
    if ('unavailable' in end) {
      // Keep files alive if the prompt joined another turn. Only its owner reports the result.
      if (hasAttachments && end.unavailable === 'shared') {
        try {
          const shared = await state.deps.watchTurns(true)
          try {
            state.watches.add(shared)
            if (!state.disposed()) {
              await shared.next(send)
            }
          } finally {
            state.watches.delete(shared)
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
        state.pushText(turn, COPY.unreadable)
      }
      return
    }
    if (end.outcome === 'success') {
      const message = end.message.trim()
      // Only the exact marker is silent: Chinese prose can follow it without a space.
      if (message !== BOT_QUIET_MARKER) {
        state.pushText(turn, message || COPY.emptyText)
      }
    } else {
      const reason = end.error?.trim() || COPY.unreadable
      state.pushText(turn, `${COPY.failedPrefix}${reason}`)
    }
  } catch (error) {
    settled = true
    if (!stoppedForAsk && !state.disposed()) {
      state.pushText(
        turn,
        `${COPY.failedPrefix}${error instanceof Error ? error.message : String(error)}`
      )
    }
  } finally {
    state.mainSends.delete(send)
    if (askFallback) {
      clearTimeout(askFallback)
      state.inFlightTimers.delete(askFallback)
    }
    if (watch) {
      state.watches.delete(watch)
      watch.dispose()
    }
    turnDone()
  }
}
