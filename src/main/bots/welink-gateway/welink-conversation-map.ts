// The bot's WeLink conversations and the Orca session each one talks in: persisted per bot so a
// restart finds the same conversation on the same session and a group keeps its history.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { welinkGatewayFolder } from './welink-gateway-paths'

export type WelinkConversationEntry = {
  /** The session id this gateway named and WeLink echoes back on every chat of the conversation. */
  toolSessionId: string
  welinkSessionId: string
  /** The WeLink group; null in the assistant's direct chat. */
  groupId: string | null
  chatReceived?: boolean
  /** The bot's Orca session taking this conversation's messages; null until its first one ran. */
  orcaSessionId: string | null
  createdAt: number
  lastUsedAt: number
}

const FILE_VERSION = 1

type StoredMap = {
  version: number
  conversations: Record<string, WelinkConversationEntry>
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
    (entry.orcaSessionId === null || typeof entry.orcaSessionId === 'string')
  )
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
      if (
        typeof parsed === 'object' &&
        parsed !== null &&
        (parsed as StoredMap).version === FILE_VERSION
      ) {
        for (const [key, value] of Object.entries((parsed as StoredMap).conversations ?? {})) {
          if (isEntry(value) && value.toolSessionId === key) {
            entries.set(key, value)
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

  /** create_session also has a null group until the first chat identifies its target. */
  pushTargets(groupId: string | null): WelinkConversationEntry[] {
    return [...this.load().values()].filter(
      (entry) =>
        entry.groupId === groupId &&
        (groupId !== null || entry.chatReceived === true || !!entry.orcaSessionId)
    )
  }

  put(entry: WelinkConversationEntry): void {
    this.load().set(entry.toolSessionId, entry)
    this.flush()
  }

  /** The Orca session that took the conversation; a send that named it records it here. */
  setOrcaSession(toolSessionId: string, orcaSessionId: string): void {
    const entries = this.load()
    const entry = entries.get(toolSessionId)
    if (entry && entry.orcaSessionId !== orcaSessionId) {
      entries.set(toolSessionId, { ...entry, orcaSessionId })
      this.flush()
    }
  }

  /** `/new` and `/clear`: the next message starts a fresh conversation in the bot's home. */
  resetOrcaSession(toolSessionId: string): void {
    const entries = this.load()
    const entry = entries.get(toolSessionId)
    if (entry?.orcaSessionId) {
      entries.set(toolSessionId, { ...entry, chatReceived: true, orcaSessionId: null })
      this.flush()
    }
  }

  touch(toolSessionId: string, at: number = Date.now()): void {
    const entries = this.load()
    const entry = entries.get(toolSessionId)
    if (entry) {
      entries.set(toolSessionId, { ...entry, lastUsedAt: at })
      this.flush()
    }
  }

  private flush(): void {
    const conversations: Record<string, WelinkConversationEntry> = {}
    for (const [key, entry] of this.load()) {
      conversations[key] = entry
    }
    const body: StoredMap = { version: FILE_VERSION, conversations }
    mkdirSync(join(this.file, '..'), { recursive: true })
    const temp = `${this.file}.tmp`
    writeFileSync(temp, JSON.stringify(body, null, 2))
    renameSync(temp, this.file)
  }
}
