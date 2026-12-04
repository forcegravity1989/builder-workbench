/**
 * Read-only preview of the automations a human-confirmed removal will cascade-delete,
 * so the confirmation dialog can name them before the user agrees (#754). The preview
 * answers from the same authority's store the removal will mutate; it never deletes.
 */
import { z } from 'zod'
import { normalizeExecutionHostId } from './execution-host/execution-host'
import { requiredString } from './rpc-contract/rpc-param-primitives'
import type { Automation } from './automations/automation-definition'

const optionalHostId = z
  .string()
  .transform((value, ctx) => {
    const hostId = normalizeExecutionHostId(value)
    if (!hostId) {
      ctx.addIssue({ code: 'custom', message: 'Invalid host ID' })
      return z.NEVER
    }
    return hostId
  })
  .optional()

export const AutomationRemovalPreviewRequest = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('sshTarget'),
    targetId: requiredString('Missing SSH target ID')
  }),
  z.object({
    kind: z.literal('repo'),
    repoId: requiredString('Missing repository ID'),
    hostId: optionalHostId
  })
])

export type AutomationRemovalPreviewRequest = z.output<typeof AutomationRemovalPreviewRequest>

export type AutomationRemovalPreviewItem = { id: string; name: string }

export type AutomationRemovalPreviewResult = {
  automations: AutomationRemovalPreviewItem[]
  // Why: a multi-project aggregate sets this when some owners could not be checked, so the
  // dialog shows the list as incomplete (Unknown) rather than clean. A single-target preview
  // signals failure by rejecting; the server never sets this (#754).
  error?: boolean
}

export function toAutomationRemovalPreview(
  automations: readonly Automation[]
): AutomationRemovalPreviewResult {
  return {
    automations: automations.map((automation) => ({ id: automation.id, name: automation.name }))
  }
}
