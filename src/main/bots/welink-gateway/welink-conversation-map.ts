// The bot's WeLink conversations and the Orca session a message continues: persisted per bot so a
// restart finds the same conversation on the same sessions. Serial mode gives the whole conversation
// one session, as it always did; parallel mode gives each sender their own, so their questions run at
// once and stay out of each other's context. A mode switch starts everyone over.
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileDurableSync } from '../../filesystem/durable-file-write'
import { readWelinkGroupMode, type WelinkGroupMode } from './welink-group-mode'
import { welinkGatewayFolder } from './welink-gateway-paths'

export type Topic = {
  sessionId: string
  first: string
  last: string
  sender: string
  pending?: { text: string }[]
}
function validTopics(value: unknown): boolean {
  return (
    Array.isArray(value) &&
    value.every(
      (t) =>
        t &&
        typeof t.sessionId === 'string' &&
        t.sessionId &&
        typeof t.first === 'string' &&
        typeof t.last === 'string' &&
        typeof t.sender === 'string' &&
        (t.pending === undefined ||
          (Array.isArray(t.pending) &&
            t.pending.every((item: { text?: unknown } | null) => typeof item?.text === 'string')))
    )
  )
}

export type WelinkConversationEntry = {
  /** The session id this gateway named and WeLink echoes back on every chat of the conversation. */
  toolSessionId: string
  welinkSessionId: string
  /** The WeLink group; null in the assistant's direct chat. */
  privateAccount?: string
  groupId: string | null
  chatReceived?: boolean
  /** The mode these sessions were made in. A switch clears them, so nobody continues a conversation
   *  across modes and nobody inherits another sender's context. */
  parallel: boolean
  /** Which switch of that mode they were made after, so flipping back and forth still clears them. */
  modeEpoch: number
  /** Serial mode's one session for the whole conversation. */
  serialSessionId: string | null
  /** Parallel mode's session per sender, keyed by the account WeLink reports. */
  senderSessions: Record<string, string>
  topics?: Topic[]
  fresh?: string[]
  createdAt: number
  lastUsedAt: number
}

const FILE_VERSION = 2

type StoredMap = {
  version: number
  conversations: Record<string, WelinkConversationEntry>
}

function isSenderSessions(value: unknown): value is Record<string, string> {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    Object.values(value).every((id) => typeof id === 'string')
  )
}

function isEntry(value: unknown): value is WelinkConversationEntry {
  if (typeof value !== 'object' || value === null) {
    return false
  }
  const entry = value as Record<string, unknown>
  return (
    typeof entry.toolSessionId === 'string' &&
    typeof entry.welinkSessionId === 'string' &&
    (entry.groupId === null || typeof entry.groupId === 'string') &&
    typeof entry.parallel === 'boolean' &&
    typeof entry.modeEpoch === 'number' &&
    (entry.serialSessionId === null || typeof entry.serialSessionId === 'string') &&
    (entry.topics === undefined || validTopics(entry.topics)) &&
    (entry.fresh === undefined ||
      (Array.isArray(entry.fresh) && entry.fresh.every((s) => typeof s === 'string'))) &&
    isSenderSessions(entry.senderSessions)
  )
}

/** v1 gave the whole conversation one session and had no mode: it is serial, and keeps its session. */
function fromV1(value: unknown): unknown {
  if (typeof value !== 'object' || value === null) {
    return value
  }
  const { orcaSessionId, ...rest } = value as Record<string, unknown>
  return {
    ...rest,
    parallel: false,
    modeEpoch: 0,
    serialSessionId: orcaSessionId ?? null,
    senderSessions: {}
  }
}

export class WelinkConversationStore {
  private readonly file: string
  private entries: Map<string, WelinkConversationEntry> | null = null

  constructor(
    private readonly botId: string,
    private readonly folder: string = welinkGatewayFolder()
  ) {
    this.file = join(folder, `${botId}.conversations.json`)
  }

  /** The bot's current mode, read from its own file so a settings write is seen at once. */
  mode(): WelinkGroupMode {
    return readWelinkGroupMode(this.botId, this.folder)
  }

  private load(): Map<string, WelinkConversationEntry> {
    if (this.entries) {
      return this.entries
    }
    const entries = new Map<string, WelinkConversationEntry>()
    try {
      const parsed = JSON.parse(readFileSync(this.file, 'utf8')) as unknown
      if (typeof parsed === 'object' && parsed !== null) {
        const stored = parsed as StoredMap
        const legacy = stored.version === 1
        if (legacy || stored.version === FILE_VERSION) {
          for (const [key, value] of Object.entries(stored.conversations ?? {})) {
            const entry = legacy ? fromV1(value) : value
            if (isEntry(entry) && entry.toolSessionId === key) {
              entries.set(key, entry)
            }
          }
        }
      }
    } catch {
      // Missing or unreadable: the conversations start over instead of failing the gateway.
      entries.clear()
    }
    this.entries = entries
    return entries
  }

  get(toolSessionId: string): WelinkConversationEntry | null {
    return this.load().get(toolSessionId) ?? null
  }

  resolvePushTarget(
    groupId: string | null
  ): WelinkConversationEntry | 'SESSION_NOT_FOUND' | 'SESSION_AMBIGUOUS' {
    let target: WelinkConversationEntry | undefined
    for (const entry of this.load().values()) {
      if (
        (entry.groupId !== groupId && groupAddress(entry.groupId).id !== groupId) ||
        entry.chatReceived === false
      ) {
        continue
      }
      // Before chatReceived, a reset direct chat looked just like a pending create_session.
      // Ignoring either could silently route a private message to someone else.
      if (
        target ||
        (groupId === null &&
          entry.chatReceived !== true &&
          !entry.serialSessionId &&
          Object.keys(entry.senderSessions).length === 0)
      ) {
        return 'SESSION_AMBIGUOUS'
      }
      target = entry
    }
    return target ?? 'SESSION_NOT_FOUND'
  }

  private entryForMode(
    toolSessionId: string,
    mode: WelinkGroupMode
  ): WelinkConversationEntry | null {
    const entry = this.get(toolSessionId)
    return entry?.parallel === mode.parallel && entry.modeEpoch === mode.epoch ? entry : null
  }

  put(entry: WelinkConversationEntry): void {
    this.load().set(entry.toolSessionId, entry)
    this.flush()
  }

  /** Switching mode starts everyone over: neither mode reads the other's sessions, and the old ones
   *  stay in Monica as history. Compared per message against the mode read as that message is
   *  processed, so a restart, a failed write, or a switch made while it waited cannot leave a
   *  conversation continuing in the mode it was switched away from. */
  useMode(toolSessionId: string, mode: WelinkGroupMode): void {
    const entries = this.load()
    const entry = entries.get(toolSessionId)
    if (!entry || (entry.parallel === mode.parallel && entry.modeEpoch === mode.epoch)) {
      return
    }
    entries.set(toolSessionId, {
      ...entry,
      topics: undefined,
      fresh: undefined,
      parallel: mode.parallel,
      modeEpoch: mode.epoch,
      serialSessionId: null,
      senderSessions: {}
    })
    this.flush()
  }

  /** The session this message continues, or null to start one. In parallel mode only the sender's
   *  own: another sender's session is never theirs to continue or to cancel. */
  sessionFor(toolSessionId: string, sender: string, mode: WelinkGroupMode): string | null {
    const entry = this.entryForMode(toolSessionId, mode)
    if (!entry) {
      return null
    }
    if (!mode.parallel) {
      return entry.serialSessionId
    }
    return Object.hasOwn(entry.senderSessions, sender) ? entry.senderSessions[sender] : null
  }

  /** The Orca session that took this message; a send that named it records it here. */
  setOrcaSession(
    toolSessionId: string,
    sender: string,
    mode: WelinkGroupMode,
    orcaSessionId: string
  ): void {
    const current = this.mode()
    if (current.parallel !== mode.parallel || current.epoch !== mode.epoch) {
      return
    }
    const entry = this.entryForMode(toolSessionId, mode)
    if (!entry || this.sessionFor(toolSessionId, sender, mode) === orcaSessionId) {
      return
    }
    const next: WelinkConversationEntry = mode.parallel
      ? { ...entry, senderSessions: { ...entry.senderSessions, [sender]: orcaSessionId } }
      : { ...entry, serialSessionId: orcaSessionId }
    this.put(next)
  }

  /** `/new`: the next message starts fresh. In parallel mode that is this sender alone;
   *  in serial mode the conversation has only the one session to reset. */
  resetOrcaSession(toolSessionId: string, sender: string, mode: WelinkGroupMode): void {
    const entry = this.entryForMode(toolSessionId, mode)
    if (!entry) {
      return
    }
    const next: WelinkConversationEntry = mode.parallel
      ? {
          ...entry,
          ...(mode.smart ? { fresh: [...new Set([...(entry.fresh ?? []), sender])] } : {}),
          senderSessions: omitSender(entry.senderSessions, sender)
        }
      : { ...entry, serialSessionId: null }
    this.put(next)
  }

  touch(toolSessionId: string, at: number = Date.now()): void {
    const entries = this.load()
    const entry = entries.get(toolSessionId)
    if (entry) {
      entries.set(toolSessionId, { ...entry, lastUsedAt: at })
      this.flush()
    }
  }

  /** The in-memory map already routes this process, so a write that still fails after the native
   *  Windows retries only costs the restart read-back: a sender whose session is not persisted starts
   *  a new one, which is their own. Letting it throw would instead drop the message with no reply. */
  private flush(): void {
    const conversations: Record<string, WelinkConversationEntry> = {}
    for (const [key, entry] of this.load()) {
      conversations[key] = entry
    }
    const body: StoredMap = { version: FILE_VERSION, conversations }
    try {
      mkdirSync(join(this.file, '..'), { recursive: true })
      writeFileDurableSync(`${this.file}.tmp`, this.file, JSON.stringify(body, null, 2))
    } catch {
      // Unwritable folder or a lock that outlived the retries: keep serving from memory.
    }
  }
}

function omitSender(sessions: Record<string, string>, sender: string): Record<string, string> {
  const rest = { ...sessions }
  delete rest[sender]
  return rest
}

// The gateway scopes a group to the current assistant. WeLink CLI takes the numeric ID alone.
export function groupAddress(raw: string | null) {
  const match = raw?.match(/^(\d+)#(dig_[\w.-]+)$/)
  return { id: match?.[1] ?? raw, assistant: match?.[2] }
}
