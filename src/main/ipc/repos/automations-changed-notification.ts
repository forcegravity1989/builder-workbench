import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import type { AutomationsChangedPayload } from '../../../shared/remote-runtime/session-graph/runtime-client-events'

type AutomationsChangeNotifier = Pick<OrcaRuntimeService, 'notifyAutomationsChanged'>

// Why module-level: removal IPC handlers cascade-delete automations outside the
// automation service, so they need the same client-event entry point the service
// uses without each handler closing over the runtime (#754).
let automationsChangeNotifier: AutomationsChangeNotifier | null = null

export function setAutomationsChangeNotifier(notifier: AutomationsChangeNotifier): void {
  automationsChangeNotifier = notifier
}

export function notifyAutomationsChangedForRemoval(payload: AutomationsChangedPayload = {}): void {
  try {
    automationsChangeNotifier?.notifyAutomationsChanged(payload)
  } catch (err) {
    // Why: a broadcast failure must never fail the removal the user actually asked for.
    console.error('[automations] failed to notify clients of removal cascade', err)
  }
}
