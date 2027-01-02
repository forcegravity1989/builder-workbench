import type { Session } from 'electron'
import type { NetworkProxySettings } from '../../../shared/network/network-proxy'
import { readNetworkProxySettings } from '../../browser/network/execution-routes/browser-network-proxy-settings-source'
import { applyProxySettingsToSession } from '../../network/proxy-settings'

const accountSessions = new Set<Session>()

export function registerAccountProxySession(session: Session): {
  ready: Promise<unknown>
  dispose(): void
} {
  accountSessions.add(session)
  return {
    ready: applyProxySettingsToSession(session, readNetworkProxySettings() ?? {}),
    dispose: () => accountSessions.delete(session)
  }
}

export async function applyProxyToAccountSessions(
  settings: NetworkProxySettings
): Promise<void> {
  await Promise.all(
    [...accountSessions].map((session) => applyProxySettingsToSession(session, settings))
  )
}
