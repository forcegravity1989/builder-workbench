import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { writeFileAtomicallyIfUnchanged } from '../filesystem/atomic-file-publication'

/**
 * Behind a re-signing corporate gateway the agent's HTTP/1 transport dies with an OpenSSL
 * record-header failure while HTTP/2 works. `useHttp1ForAgent` is the only local switch that
 * decides it: `serverConfigCache.serverHttp2Config` is server-owned and gets rewritten on the
 * next refresh, so a value written there does not reach the transport decision.
 */
export function disableCursorAgentHttp1(configText: string): string | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(configText)
  } catch {
    return null
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return null
  }
  const record = parsed as Record<string, unknown>
  const network = record.network
  if (!network || typeof network !== 'object' || Array.isArray(network)) {
    return null
  }
  const networkRecord = network as Record<string, unknown>
  if (networkRecord.useHttp1ForAgent !== true) {
    return null
  }
  const rewritten = JSON.stringify(
    { ...record, network: { ...networkRecord, useHttp1ForAgent: false } },
    null,
    2
  )
  return configText.endsWith('\n') ? `${rewritten}\n` : rewritten
}

/** cursor-agent resolves its config dir as CURSOR_CONFIG_DIR, then XDG_CONFIG_HOME/cursor, then ~/.cursor. */
export function cursorCliConfigPath(
  env: Readonly<Record<string, string | undefined>> = process.env
): string {
  const pinned = env.CURSOR_CONFIG_DIR?.trim()
  if (pinned) {
    return join(pinned, 'cli-config.json')
  }
  const xdg = env.XDG_CONFIG_HOME?.trim()
  const configDir = xdg ? join(xdg, 'cursor') : join(homedir(), '.cursor')
  return join(configDir, 'cli-config.json')
}

export type CursorHttp1RepairOutcome = 'repaired' | 'unchanged' | 'failed'

/** Rewrites the file only when it currently forces HTTP/1; a missing or unparseable file is left alone. */
export async function repairCursorAgentHttp1(
  env: Readonly<Record<string, string | undefined>> = process.env
): Promise<CursorHttp1RepairOutcome> {
  const path = cursorCliConfigPath(env)
  let current: string
  try {
    current = await readFile(path, 'utf8')
  } catch {
    return 'unchanged'
  }
  const rewritten = disableCursorAgentHttp1(current)
  if (rewritten === null) {
    return 'unchanged'
  }
  try {
    // The compare-and-swap keeps a concurrent cursor-agent refresh from being rolled back, and the
    // temp-file rename keeps an interrupted write from truncating the rest of the config.
    return writeFileAtomicallyIfUnchanged(path, current, rewritten) ? 'repaired' : 'unchanged'
  } catch (error) {
    // A silent failure would leave the user facing the raw OpenSSL error with no hint that a repair
    // was attempted and blocked, which is the diagnosis gap this fix exists to close.
    console.warn(`[cursor] could not clear the HTTP/1 override in ${path}:`, error)
    return 'failed'
  }
}
