// A bot automation run's turn: started before its prompt is sent, it ends when the run's own turn does.
import { randomUUID } from 'node:crypto'
import type { AgentJournalTurnOutcome } from '../../shared/agent-status/lifecycle/agent-turn-outcome'
import type {
  AgentJournalSubmission,
  AgentJournalTurnLifecycle
} from '../../shared/agent-session/journal/agent-session-journal-types'
import { structuredAgentSessionTurnReply } from '../../shared/agent-session/requests/structured-agent-session-turn-reply'
import { structuredAgentSessionTurnFailureLine } from '../../shared/agent-session/requests/structured-agent-session-turn-failure'
import { structuredAgentSessionSendTurn } from '../../shared/structured-agent-session-send-turn'
import {
  readAgentJournalTurn,
  readAgentJournalTurnOutcome
} from '../../shared/agent-session/lifecycle/records/agent-session-turn-record'
import type { AgentSessionSubscribeEvent } from '../../shared/agent-session/agent-session-wire'
import type { StructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-host'
import { createKeyedTrailingEdgeCoalescer } from '../runtime/client/events/keyed-trailing-edge-coalescer'
import { observeStructuredSend } from '../native-chat/agent-session-wire/delivery/structured-agent-session-send-observation'
import { refusalIsTransientStartFailure } from '../../shared/agent-session/requests/structured-agent-session-dispatch-rejection'
import type { BackgroundRunPower } from './bot-background-run'
import { createBackgroundWait, resolveRunBackgroundWork } from './bot-run-background-work'

/** Why a run has no result of its own (result_unavailable). */
export type BotRunUnavailable =
  /** Its queued message left the queue before it went. */
  | 'removed'
  /** Its queued message was edited before it went, so the answer is to another prompt. */
  | 'edited'
  /** Another message went, or may have gone, into the turn that answered it. */
  | 'shared'
  /** No turn can be told as its own. */
  | 'unattributed'
  /** Its turn's end could not be read. */
  | 'unread'

export type BotTurnEnd =
  | {
      outcome: AgentJournalTurnOutcome
      message: string
      error?: string
      /** Why the agent refused the prompt before any turn, such as a failed start. */
      refusal?: AgentJournalSubmission['rejection']
      /** True when the send was rejected before opening any turn. */
      refused?: true
      /** Run-owned background work outlasted the awake-time wait cap; settled with latest prose. */
      backgroundTimedOut?: true
    }
  | { unavailable: BotRunUnavailable }

/** Pre-start failure flags for a bot turn end rejected before any turn opened. */
export function botTurnStartFailureFlags(
  ended: Extract<BotTurnEnd, { outcome: AgentJournalTurnOutcome }>
): { notStarted?: true; retryableStartFailure?: true } {
  if (ended.refused !== true && ended.refusal === undefined) {
    return {}
  }
  return {
    notStarted: true,
    ...(refusalIsTransientStartFailure(ended.refusal)
      ? { retryableStartFailure: true as const }
      : {})
  }
}

/** The message a run sent, which names the turn it started, and its body's fingerprint, which a
 *  queued card keeps until it is edited. */
export type BotRunSend = {
  supplements?: Map<string, string>
  sessionId: string
  clientMessageId: string
  fingerprint: string
}

export type BotTurnWatch = {
  /** The end of the turn this send started; the watch ends with it. */
  next(send: BotRunSend): Promise<BotTurnEnd>
  dispose(): void
}

type BotTurnHost = Pick<
  StructuredAgentSessionHost,
  'subscribeTurnCompletions' | 'subscribe' | 'journalReads' | 'currentWork'
> & {
  reads?: Partial<
    Pick<StructuredAgentSessionHost['reads'], 'readBackgroundWork' | 'subscribeBackgroundWork'>
  >
}

/** Streaming changes the journal many times a second; the run re-reads it once it settles. */
const JOURNAL_WAKE = { flushMs: 300, maxWaitMs: 2_000 }

const unavailable = (reason: BotRunUnavailable): BotTurnEnd => ({ unavailable: reason })

export async function peekRunTurn(host: BotTurnHost, send: BotRunSend): Promise<RunTurnState> {
  return readRunTurnState(host, send, true, true)
}

type RunTurnState = { end: BotTurnEnd | null; asking: boolean; waitingBackground?: boolean }

const turnState = (end: BotTurnEnd | null, asking = false): RunTurnState => ({ end, asking })

async function readRunTurnState(
  host: BotTurnHost,
  send: BotRunSend,
  ownTurnOnly: boolean,
  peek: boolean,
  signal?: AbortSignal,
  waitForBackground = false,
  capExpired = false
): Promise<RunTurnState> {
  // The rows that place this send's turn, not the whole chat: the run re-reads at each change.
  // It reads turns, prompts and prose, never tool output.
  const observed = await observeStructuredSend(host, send, { withoutToolOutput: true }, { signal })
  const queued = observed.card?.state === 'waiting'
  const { items } = observed.journal
  // The opener may include only WeLink supplements admitted with the exact same body.
  // Any other input (including a local interruption) still suppresses the group reply.
  const verified = send.supplements
  const journal = verified
    ? {
        ...observed.journal,
        submissions: observed.journal.submissions.filter(
          (row) =>
            !row.payloadFingerprint || verified.get(row.clientMessageId) !== row.payloadFingerprint
        )
      }
    : observed.journal
  const placed = structuredAgentSessionSendTurn(journal, send)
  let sent: { itemId: string; turn: AgentJournalTurnLifecycle }
  switch (placed.kind) {
    case 'unsent':
      return turnState(queued ? null : unavailable('removed'))
    case 'edited':
      return turnState(unavailable('edited'))
    case 'shared':
      // Its prompt is handled in that turn, so the run ends as it does; never with its answer.
      if (ownTurnOnly || !placed.turn) {
        return turnState(unavailable('shared'))
      }
      sent = placed.turn
      break
    case 'pending':
      return turnState(null)
    case 'refused':
      return turnState({
        outcome: 'failure',
        message: '',
        refused: true,
        ...(placed.rejection ? { refusal: placed.rejection } : {})
      })
    case 'none':
      return turnState(unavailable('unattributed'))
    case 'turn':
      sent = placed
      break
  }
  const shared = placed.kind === 'shared'
  const outcome = readAgentJournalTurnOutcome(sent.turn)
  // A turn that stops on a question for the user has not finished yet; a failure still ends it.
  // Only the live WeLink preview needs to surface questions before the turn settles.
  const checkPrompt = sent.turn.state === 'running' ? peek : outcome === 'success'
  const asking = checkPrompt && (await observed.asking(sent.itemId)) !== null
  if (sent.turn.state === 'running' || (outcome === 'success' && asking)) {
    return turnState(null, asking)
  }
  if (shared && outcome === 'success') {
    return turnState(unavailable('shared'))
  }
  if (!outcome) {
    return turnState(unavailable('unread'))
  }
  if (waitForBackground && !shared && outcome === 'success') {
    const result = resolveRunBackgroundWork(
      observed.journal,
      sent,
      host.reads?.readBackgroundWork?.(send.sessionId).blocking ?? false,
      capExpired
    )
    return result === 'waiting-background'
      ? { ...turnState(null), waitingBackground: true }
      : turnState(result)
  }
  const reply = shared ? undefined : structuredAgentSessionTurnReply(items, sent.itemId)
  return turnState({
    outcome,
    message: (outcome === 'success' ? reply?.botProse : undefined) || reply?.prose || '',
    ...(outcome === 'failure'
      ? { error: structuredAgentSessionTurnFailureLine(items, sent.itemId) }
      : {})
  })
}

function batchWorkSignature(
  fields: Pick<
    Extract<AgentSessionSubscribeEvent, { type: 'batch' }>,
    'latestTurn' | 'actionablePromptIds' | 'working'
  >
): string | undefined {
  if (
    fields.latestTurn === undefined &&
    fields.actionablePromptIds === undefined &&
    fields.working === undefined
  ) {
    return undefined
  }
  return JSON.stringify([
    fields.latestTurn ?? null,
    fields.actionablePromptIds ?? null,
    fields.working ?? null
  ])
}

/** Output-only batches with unchanged turn/prompt state cannot change a send's placement or end. */
function batchChangesTurnEvidence(
  event: Extract<AgentSessionSubscribeEvent, { type: 'batch' }>,
  workChanged: boolean
): boolean {
  if (!event.batch || event.queuedMessages !== undefined || workChanged) {
    return true
  }
  const { items, submissions, removedItemIds } = event.batch
  return (
    Boolean(submissions?.length) ||
    Boolean(removedItemIds?.length) ||
    items.some(({ body }) =>
      body.kind === 'message'
        ? body.role === 'user'
        : body.kind === 'approval' ||
          body.kind === 'question' ||
          readAgentJournalTurn(body) !== null
    )
  )
}

/** Started before the prompt is sent, so a turn that ends before its session id is known still
 *  counts. The run re-reads its turn at each turn end and journal change in its session: in a busy
 *  Chat other turns end first, and a turn end is announced only once no queued send is owed. */
export function watchBotTurnEnds(
  host: BotTurnHost,
  options?: {
    ownTurnOnly?: boolean
    waitForBackgroundWork?: boolean
    power?: Pick<BackgroundRunPower, 'awakeNow'>
    backgroundWaitLimitMs?: number
  }
): BotTurnWatch {
  const waitForBackground = options?.waitForBackgroundWork === true
  const bgLimitMs = options?.backgroundWaitLimitMs ?? 30 * 60 * 1000
  const turnEnds = new Map<string, number>()
  const abort = new AbortController()
  let ended = false
  let wake = (): void => {}
  let disposeJournal = (): void => {}
  const stopped = () => new Error('Orca stopped watching this run before it reported completion.')
  const unsubscribeCompletions = host.subscribeTurnCompletions({
    id: `bot-run:${randomUUID()}`,
    emit: (event) => {
      if (event.type === 'end') {
        ended = true
        abort.abort(stopped())
        disposeJournal()
      } else if (event.type === 'completion') {
        const { sessionId } = event.completion
        turnEnds.set(sessionId, (turnEnds.get(sessionId) ?? 0) + 1)
      } else {
        return
      }
      wake()
    }
  })
  const dispose = (): void => {
    ended = true
    abort.abort(stopped())
    turnEnds.clear()
    disposeJournal()
    wake()
    unsubscribeCompletions()
  }
  return {
    dispose,
    next: async (send) => {
      if (ended) {
        throw stopped()
      }
      let changes = 0
      let lastWorkSignature: string | undefined
      let waitingBackground = false
      const journalChanged = createKeyedTrailingEdgeCoalescer(() => {
        changes += 1
        wake()
      }, JOURNAL_WAKE)
      const bgWait = createBackgroundWait(host.reads?.subscribeBackgroundWork, send.sessionId, {
        enabled: waitForBackground,
        limitMs: bgLimitMs,
        power: options?.power,
        onClear: () => !ended && ((changes += 1), waitingBackground && wake()),
        onExpire: () => !ended && ((changes += 1), wake())
      })
      disposeJournal = () => (journalChanged.dispose(), bgWait.stop())
      // Without it the run still wakes at turn ends.
      const unsubscribe = await host
        .subscribe({
          id: `bot-run:${randomUUID()}`,
          sessionId: send.sessionId,
          emit: (event) => {
            if (ended) {
              return
            }
            if (event.type === 'snapshot' || event.type === 'reset') {
              lastWorkSignature = event.page ? batchWorkSignature(event.page) : undefined
              journalChanged.schedule(send.sessionId)
              return
            }
            if (event.type === 'batch') {
              const signature = batchWorkSignature(event)
              const workChanged = signature !== undefined && signature !== lastWorkSignature
              if (signature !== undefined) {
                lastWorkSignature = signature
              }
              if (batchChangesTurnEvidence(event, workChanged)) {
                journalChanged.schedule(send.sessionId)
              }
            }
          }
        })
        .catch(() => () => {})
      disposeJournal = () => {
        disposeJournal = () => {}
        journalChanged.dispose()
        bgWait.stop()
        unsubscribe()
      }
      const seen = () => (turnEnds.get(send.sessionId) ?? 0) + changes
      try {
        while (!ended) {
          const before = seen()
          // A journal that can't be read can't tell which turn was the run's.
          const state = await readRunTurnState(
            host,
            send,
            options?.ownTurnOnly === true,
            false,
            abort.signal,
            waitForBackground,
            bgWait.expired()
          ).catch(() => turnState(unavailable('unread')))
          const { end } = state
          waitingBackground = state.waitingBackground === true
          if (waitingBackground) {
            bgWait.arm()
          } else if (end && !ended) {
            return end
          }
          while (!ended && seen() === before) {
            await new Promise<void>((resolve) => (wake = resolve))
          }
        }
        throw stopped()
      } finally {
        dispose()
      }
    }
  }
}
