// Whether one bot's WeLink groups run their senders in parallel. BW-owned per-bot state beside the
// sealed pair and the conversation map: the native Bot record carries no WeLink fields, and a mode
// only this gateway reads does not belong in the bot protocol every host and phone shares.
// Absent is serial, so a bot configured before this switch keeps the behavior it already had.
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileDurableSync } from '../../filesystem/durable-file-write'
import { welinkGatewayFolder } from './welink-gateway-paths'

const FILE_VERSION = 1

type StoredMode = { version: number; parallel: boolean }

function modeFile(botId: string, folder: string): string {
  return join(folder, `${botId}.group-mode.json`)
}

/** Read per message, not cached: the settings page writes it in this same process, and a stale cache
 *  would keep routing on the mode its owner just switched away from. */
export function readWelinkGroupParallel(
  botId: string,
  folder: string = welinkGatewayFolder()
): boolean {
  try {
    const stored = JSON.parse(readFileSync(modeFile(botId, folder), 'utf8')) as StoredMode
    return stored.version === FILE_VERSION && stored.parallel === true
  } catch {
    // Missing or unreadable: serial, the behavior a bot had before the switch existed.
    return false
  }
}

/** Throws when it cannot be written: a switch the owner made must not read back as the old mode. */
export function writeWelinkGroupParallel(
  botId: string,
  parallel: boolean,
  folder: string = welinkGatewayFolder()
): void {
  const file = modeFile(botId, folder)
  mkdirSync(join(file, '..'), { recursive: true })
  const body: StoredMode = { version: FILE_VERSION, parallel }
  writeFileDurableSync(`${file}.tmp`, file, JSON.stringify(body, null, 2))
}
