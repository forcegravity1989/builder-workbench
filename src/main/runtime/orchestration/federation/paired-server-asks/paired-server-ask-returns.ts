// Replies and notices this computer's agents owe asks from a paired server's agents wait in its
// relay queue; it hands them back as soon as one is queued, since the server can't pull from here.
import { peerMailPairing } from '../peer-mail/peer-mail-delivery'
import { acknowledgePeerReplies } from '../peer-mail/peer-file-receipts'
import { PeerMailAckParams } from '../../../../../shared/rpc-contract/orchestration/orchestration-peer-mail-params'
import { z } from 'zod'
import { lazyZodSchema } from '../../../../../shared/schema/lazy-zod-schema'
import type { OrcaRuntimeService } from '../../../orca-runtime'
import type { PairedServerAsks } from './paired-server-asks-pull'

const RETURN_TIMEOUT_MS = 15_000
const PAGE = 50

const Returned = lazyZodSchema(() =>
  PeerMailAckParams.extend({
    gone: z.array(z.string())
  })
)

// Per server: a flush is running, and whether a wake landed while it ran.
type Flush = { again: boolean; done: Promise<void>; asks: PairedServerAsks }
const flushingByRuntime = new WeakMap<object, Map<string, Flush>>()

const OWED_SQL = `SELECT DISTINCT c.conversation_id FROM peer_mail_conversations c
  JOIN federation_relay_items i ON i.dispatch_id = c.conversation_id
  WHERE c.role = 'peer' AND c.environment_id = ? AND i.direction = 'to_home' AND i.acked_at IS NULL
  ORDER BY c.conversation_id`

/** One page to the server; true when more may be waiting. */
async function returnPage(runtime: OrcaRuntimeService, asks: PairedServerAsks): Promise<boolean> {
  const db = runtime.getOrchestrationDb()
  const conversations = db.db
    .prepare(OWED_SQL)
    .all(asks.environmentId)
    .map((row) => String(row.conversation_id))
  const page = conversations
    .flatMap((id) => db.listPendingFederationRelay(id, 'to_home', PAGE))
    .slice(0, PAGE)
  if (page.length === 0) {
    return false
  }
  // An older loop may finish a page after a new pairing became active. It must not
  // retire the new pairing's replies or send the old page with the new credential.
  const server = await runtime.resolveOrchestrationWorkerServer(asks.environmentId)
  if (
    runtime.getOrchestrationDb() !== db ||
    peerMailPairing(server) !== asks.pairing ||
    server.peerFingerprint !== asks.serverKey
  ) {
    return false
  }
  // An environment can be paired again before its old queued replies are flushed.
  const stale = new Map<string, number>()
  const items = page.filter((item) => {
    if (db.getPeerMailConversation(item.dispatch_id)?.peer_fingerprint === asks.pairing) {
      return true
    }
    stale.set(item.dispatch_id, item.sequence)
    return false
  })
  for (const [conversationId, throughSequence] of stale) {
    acknowledgePeerReplies(runtime, db, { conversationId, throughSequence })
  }
  if (items.length === 0) {
    return page.length === PAGE
  }
  const sentThrough = new Map<string, number>()
  for (const item of items) {
    sentThrough.set(
      item.dispatch_id,
      Math.max(sentThrough.get(item.dispatch_id) ?? 0, item.sequence)
    )
  }
  const returned = Returned.parse(
    await runtime.callOrchestrationWorkerServer(
      asks.environmentId,
      'orchestration.peerMailReturn',
      {
        items: items.map((item) => ({
          conversationId: item.dispatch_id,
          sequence: item.sequence,
          messageId: item.message_id,
          kind: item.kind,
          payload: item.payload
        }))
      },
      RETURN_TIMEOUT_MS,
      undefined,
      { expectedEnvironmentPairingRevision: server.pairingRevision }
    )
  )
  for (const ack of returned.acknowledgments) {
    const sentMax = sentThrough.get(ack.conversationId)
    if (sentMax === undefined) {
      continue
    }
    acknowledgePeerReplies(runtime, db, {
      ...ack,
      throughSequence: Math.min(ack.throughSequence, sentMax)
    })
  }
  // A conversation the server no longer has under this pairing: its askers were told there.
  for (const conversationId of returned.gone) {
    const sentMax = sentThrough.get(conversationId)
    if (sentMax === undefined) {
      continue
    }
    acknowledgePeerReplies(runtime, db, {
      conversationId,
      throughSequence: sentMax
    })
  }
  return page.length === PAGE
}

/** Hands back what is owed now; a failure leaves it queued for the next wake or pull. A call while
 *  one runs makes it page again, and resolves when it ends. */
export function flushPairedServerReturns(
  runtime: OrcaRuntimeService,
  asks: PairedServerAsks
): Promise<void> {
  const flushing = flushingByRuntime.get(runtime) ?? new Map<string, Flush>()
  flushingByRuntime.set(runtime, flushing)
  const running = flushing.get(asks.environmentId)
  if (running) {
    running.asks = asks
    running.again = true
    return running.done
  }
  const state: Flush = { again: true, done: Promise.resolve(), asks }
  flushing.set(asks.environmentId, state)
  state.done = (async () => {
    try {
      while (state.again) {
        state.again = false
        if (await returnPage(runtime, state.asks)) {
          state.again = true
        }
      }
    } catch (error) {
      console.warn(`[orchestration] Returning replies to ${asks.serverName} failed:`, error)
    } finally {
      flushing.delete(asks.environmentId)
    }
  })()
  return state.done
}
