import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { welinkGatewayFolder } from './welink-gateway-paths'
import type { WelinkGatewayService } from './welink-gateway-service'

// Quit and bot deletion must see the current gateway without loading chat and
// automation services before Electron is ready.
let active: WelinkGatewayService | null = null

export function startWelinkGatewayService(create: () => WelinkGatewayService): void {
  active ??= create()
  void active.start()
}

export function welinkGatewayService(): WelinkGatewayService | null {
  return active
}

/** Everything a deleted bot leaves here: its sealed pair, its conversation map and its group mode. */
export function forgetWelinkGatewayState(botId: string): void {
  const folder = welinkGatewayFolder()
  rmSync(join(folder, `${botId}.welink-credentials.json`), { force: true })
  rmSync(join(folder, `${botId}.conversations.json`), { force: true })
  rmSync(join(folder, `${botId}.group-mode.json`), { force: true })
}
