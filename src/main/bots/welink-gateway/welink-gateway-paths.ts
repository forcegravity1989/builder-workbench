// Where the WeLink gateway keeps its per-bot state: under the canonical user-data folder, so
// isolated runs (E2E profiles) never touch the real setup, and never inside a bot home, which is
// the agent's own workspace.
import { join } from 'node:path'
import { getCanonicalUserDataPath } from '../../persistence/loading-store/user-data-path'

export function welinkGatewayFolder(userDataPath: string = getCanonicalUserDataPath()): string {
  return join(userDataPath, 'welink-gateway')
}
