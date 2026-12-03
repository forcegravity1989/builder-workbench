import catalog from '../../../../services/bw-share/usage-action-catalog.json'
import { track } from '@/diagnostics/telemetry/telemetry'
import { isWorkbenchShell } from './is-workbench-shell'

export function trackUsageAction(action: string, hostType?: 'local' | 'shared'): void {
  if (isWorkbenchShell()) {
    track('bw_usage_action', { action_id: action, ...(hostType ? { host_type: hostType } : {}) })
  }
}

const interactions = new Map(
  catalog.actions.flatMap((action) =>
    action.interactionId ? [[action.interactionId, action.id] as const] : []
  )
)
export function trackUsageInteraction(id: string): void {
  const action = interactions.get(id)
  if (action) {
    trackUsageAction(action)
  }
}
