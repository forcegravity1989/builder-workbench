import type { Store } from '../../persistence/loading-store/store'
import { setWorkbenchTelemetryTransport } from '../../telemetry/client'
import { resolveConsent, telemetryWithOptIn } from '../../telemetry/consent'
import { createUsageTransport } from './usage-transport'

export function installWorkbenchTelemetryTransport(
  store: Store,
  currentUserName: () => string | undefined
): void {
  applyWorkbenchTelemetryDefaultOn(store)
  setWorkbenchTelemetryTransport({
    ...createUsageTransport(() => resolveConsent(store.getSettings()).effective === 'enabled'),
    currentUserName
  })
}

export function applyWorkbenchTelemetryDefaultOn(store: Store): void {
  const settings = store.getSettings()
  if (!settings.telemetry || settings.telemetry.workbenchDefaultOnApplied) {
    return
  }
  store.updateSettings({
    telemetry: { ...telemetryWithOptIn(settings, true), workbenchDefaultOnApplied: true }
  })
}
