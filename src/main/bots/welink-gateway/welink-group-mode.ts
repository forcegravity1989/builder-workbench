// Whether one bot's WeLink groups run their senders in parallel. BW-owned per-bot state beside the
// sealed pair and the conversation map: the native Bot record carries no WeLink fields, and a mode
// only this gateway reads does not belong in the bot protocol every host and phone shares.
// Absent is serial, so a bot configured before this switch keeps the behavior it already had.
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileDurableSync } from '../../filesystem/durable-file-write'
import { welinkGatewayFolder } from './welink-gateway-paths'

const FILE_VERSION = 1

/** The mode and how many times it has been switched to. The count is what makes two flips with no
 *  message in between still start everyone over: the mode is back where it began, the count is not. */
export type WelinkGroupMode = { smart?: true; parallel: boolean; epoch: number }

type StoredMode = WelinkGroupMode & { version: number }

const SERIAL: WelinkGroupMode = { parallel: false, epoch: 0 }

function modeFile(botId: string, folder: string): string {
  return join(folder, `${botId}.group-mode.json`)
}

/** Read per message, not cached: the settings page writes it in this same process, and a stale cache
 *  would keep routing on the mode its owner just switched away from. */
export function readWelinkGroupMode(
  botId: string,
  folder: string = welinkGatewayFolder()
): WelinkGroupMode {
  try {
    const stored = JSON.parse(readFileSync(modeFile(botId, folder), 'utf8')) as StoredMode
    if (stored.version !== FILE_VERSION) {
      return SERIAL
    }
    return {
      ...(stored.smart === true && stored.parallel === true ? { smart: true as const } : {}),
      parallel: stored.parallel === true,
      epoch: typeof stored.epoch === 'number' ? stored.epoch : 0
    }
  } catch {
    // Missing or unreadable: serial, the behavior a bot had before the switch existed.
    return SERIAL
  }
}

export function readWelinkGroupParallel(
  botId: string,
  folder: string = welinkGatewayFolder()
): boolean | 'smart' {
  const mode = readWelinkGroupMode(botId, folder)
  return mode.smart ? 'smart' : mode.parallel
}

/** Throws when it cannot be written: a switch the owner made must not read back as the old mode. */
export function writeWelinkGroupParallel(
  botId: string,
  parallel: boolean | 'smart',
  folder: string = welinkGatewayFolder()
): void {
  const current = readWelinkGroupMode(botId, folder)
  // Writing the mode it already holds is not a switch. A second settings panel still showing the old
  // value must not start everyone over again when its owner flips what is already set.
  if ((current.smart ? 'smart' : current.parallel) === parallel) {
    return
  }
  const file = modeFile(botId, folder)
  mkdirSync(join(file, '..'), { recursive: true })
  const body: StoredMode = {
    version: FILE_VERSION,
    parallel: !!parallel,
    ...(parallel === 'smart' ? { smart: true as const } : {}),
    epoch: current.epoch + 1
  }
  writeFileDurableSync(`${file}.tmp`, file, JSON.stringify(body, null, 2))
}
