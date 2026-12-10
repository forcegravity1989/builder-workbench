// The bot's WeLink conversations and the Orca session each sender talks in: persisted per bot so a
// restart finds the same conversation on the same sessions. A group is one WeLink conversation but
// one Orca session per sender, so its members' questions run in parallel and stay out of each
// other's context.
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileDurableSync } from '../../filesystem/durable-file-write'
import { welinkGatewayFolder } from './welink-gateway-paths'

export type WelinkConversationEntry = {
  /** The session id this gateway named and WeLink echoes back on every chat of the conversation. */
  toolSessionId: string
  welinkSessionId: string
  /** The WeLink group; null in the assistant's direct chat. */
  groupId: string | null
  /** Each sender's own Orca session, keyed by the account WeLink reports; absent until one ran,
   *  empty once they asked for a fresh one and thereby declined the v1 session as well. */
  senderSessions: Record<string, string>
  /** The whole-conversation session of the v1 map, kept until the first sender claims it. */
  legacySessionId: string | null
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
    (entry.legacySessionId === null || typeof entry.legacySessionId === 'string') &&
    isSenderSessions(entry.senderSessions)
  )
}

/** v1 gave the whole conversation one session; it becomes the first sender's to claim. */
function fromV1(value: unknown): unknown {
  if (typeof value !== 'object' || value === null) {
    return value
  }
  const { orcaSessionId, ...rest } = value as Record<string, unknown>
  return { ...rest, senderSessions: {}, legacySessionId: orcaSessionId ?? null }
}

function ownOf(entry: WelinkConversationEntry, sender: string): string | null {
  return entry.senderSessions[sender] || null
}

export class WelinkConversationStore {
  private readonly file: string
  private entries: Map<string, WelinkConversationEntry> | null = null

  constructor(botId: string, folder: string = welinkGatewayFolder()) {
    this.file = join(folder, `${botId}.conversations.json`)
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
    }
    this.entries = entries
    return entries
  }

  get(toolSessionId: string): WelinkConversationEntry | null {
    return this.load().get(toolSessionId) ?? null
  }

  put(entry: WelinkConversationEntry): void {
    this.load().set(entry.toolSessionId, entry)
    this.flush()
  }

  /** Only a session this sender already owns. The unclaimed v1 one is nobody's yet, so commands
   *  and in-flight notices must not read it as theirs; claiming it is claimSession's job. */
  ownSession(toolSessionId: string, sender: string): string | null {
    const entry = this.load().get(toolSessionId)
    return entry ? ownOf(entry, sender) : null
  }

  /** Claims the v1 session for this sender as it reads, so two senders' first messages cannot both
   *  take it and end up sharing one context. Synchronous throughout: that is what makes it atomic. */
  claimSession(toolSessionId: string, sender: string): string | null {
    const entries = this.load()
    const entry = entries.get(toolSessionId)
    if (!entry) {
      return null
    }
    if (sender in entry.senderSessions) {
      return ownOf(entry, sender)
    }
    const legacy = entry.legacySessionId
    if (!legacy) {
      return null
    }
    entries.set(toolSessionId, {
      ...entry,
      senderSessions: { ...entry.senderSessions, [sender]: legacy },
      legacySessionId: null
    })
    this.flush()
    return legacy
  }

  /** The Orca session that took this sender's message; a send that named it records it here. */
  setOrcaSession(toolSessionId: string, sender: string, orcaSessionId: string): void {
    const entries = this.load()
    const entry = entries.get(toolSessionId)
    if (!entry || entry.senderSessions[sender] === orcaSessionId) {
      return
    }
    entries.set(toolSessionId, {
      ...entry,
      senderSessions: { ...entry.senderSessions, [sender]: orcaSessionId }
    })
    this.flush()
  }

  /** `/new` and `/clear`: this sender's next message starts fresh; the other senders keep theirs.
   *  The empty id stays behind so the v1 session cannot come back to someone who refused it. */
  resetOrcaSession(toolSessionId: string, sender: string): void {
    const entries = this.load()
    const entry = entries.get(toolSessionId)
    if (!entry || (!(sender in entry.senderSessions) && !entry.legacySessionId)) {
      return
    }
    entries.set(toolSessionId, {
      ...entry,
      senderSessions: { ...entry.senderSessions, [sender]: '' }
    })
    this.flush()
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
   *  Windows retries only costs the restart read-back. Letting it throw would instead drop the
   *  sender's message with no reply at all, on every message the bot takes. */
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
