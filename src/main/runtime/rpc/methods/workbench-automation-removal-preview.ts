import { defineWorkbenchMethod } from '../../../workbench/workbench-rpc-observability'
import { AutomationRemovalPreviewRequest } from '../../../../shared/automation-removal-preview'

// Read-only preview of the automations a confirmed removal will cascade-delete on
// this authority, so the remote removal dialog can name them before agreeing (#754).
export const WORKBENCH_AUTOMATION_REMOVAL_PREVIEW_METHODS = [
  defineWorkbenchMethod({
    name: 'workbench.automations.previewRemovalCascade',
    permission: 'workspace',
    params: AutomationRemovalPreviewRequest,
    handler: (params, { runtime }) => runtime.previewAutomationRemovalCascade(params)
  })
]
