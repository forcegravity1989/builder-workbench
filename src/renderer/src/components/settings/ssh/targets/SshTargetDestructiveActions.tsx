import { useCallback, useRef, useState, type ReactNode } from 'react'

import { useMountedRef } from '@/hooks/useMountedRef'
import { SshDestructiveActionDialog } from './SshDestructiveActionDialog'
import {
  AutomationRemovalPreviewList,
  useAutomationRemovalPreview
} from '../../../automations/AutomationRemovalPreview'
import { loadSshTargetAutomationRemovalPreview } from '@/store/repos/automation-removal-preview'
import type { AutomationRemovalPreviewItem } from '../../../../../../shared/automation-removal-preview'
import type { SshTargetBusyAction } from './ssh-target-action-state'
import { useTranslate } from '@/i18n/use-translate'

type PendingTargetAction = { id: string; label: string }

export type SshBulkRemoveRequest = {
  targets: PendingTargetAction[]
  /** Connected hosts lose their remote terminals; the confirm says how many. */
  connectedCount: number
}

export type SshBulkRemoveResult = {
  removed: PendingTargetAction[]
  failed: { target: PendingTargetAction; error: unknown }[]
}

type SshTargetDestructiveActionsRenderProps = {
  busyActionForTarget: (targetId: string) => SshTargetBusyAction | undefined
  requestRemove: (target: PendingTargetAction) => void
  requestBulkRemove: (request: SshBulkRemoveRequest) => void
}

type SshTargetDestructiveActionsProps = {
  onRemove: (targetId: string) => Promise<void>
  /** One removal inside a bulk run; throws on failure and leaves reporting to the summary. */
  removeQuietly?: (targetId: string) => Promise<void>
  onBulkRemoveFinished?: (result: SshBulkRemoveResult) => void | Promise<void>
  children: (actions: SshTargetDestructiveActionsRenderProps) => ReactNode
}

export function SshTargetDestructiveActions({
  onRemove,
  removeQuietly,
  onBulkRemoveFinished,
  children
}: SshTargetDestructiveActionsProps): React.JSX.Element {
  const t = useTranslate()
  const [pendingRemove, setPendingRemove] = useState<PendingTargetAction | null>(null)
  const [pendingBulk, setPendingBulk] = useState<SshBulkRemoveRequest | null>(null)
  const [bulkProgress, setBulkProgress] = useState<number | null>(null)
  const mountedRef = useMountedRef()
  // Hold per-target ownership through confirmed removal to block overlapping destructive actions.
  const targetActionsInFlightRef = useRef(new Map<string, SshTargetBusyAction>())
  const [targetActionsInFlight, setTargetActionsInFlight] = useState<
    Map<string, SshTargetBusyAction>
  >(new Map())

  const removePreview = useAutomationRemovalPreview(
    pendingRemove ? `ssh:${pendingRemove.id}` : null,
    () => loadSshTargetAutomationRemovalPreview(pendingRemove?.id ?? '')
  )

  // Why: the bulk confirm removes several hosts at once, so preview the union of their
  // abandoned automations; a failed check on any host reads as Unknown, never empty green (#754).
  const bulkPreview = useAutomationRemovalPreview(
    pendingBulk ? `ssh-bulk:${pendingBulk.targets.map((target) => target.id).join('|')}` : null,
    async () => {
      const targets = pendingBulk?.targets ?? []
      const settled = await Promise.allSettled(
        targets.map((target) => loadSshTargetAutomationRemovalPreview(target.id))
      )
      const byId = new Map<string, AutomationRemovalPreviewItem>()
      let error = false
      for (const outcome of settled) {
        if (outcome.status !== 'fulfilled') {
          error = true
          continue
        }
        const result = outcome.value
        if (!Array.isArray(result?.automations)) {
          error = true
          continue
        }
        if (result.error) {
          error = true
        }
        for (const automation of result.automations) {
          byId.set(automation.id, automation)
        }
      }
      return { automations: [...byId.values()], ...(error ? { error: true } : {}) }
    }
  )

  const beginTargetAction = useCallback(
    (targetId: string, action: SshTargetBusyAction): boolean => {
      if (targetActionsInFlightRef.current.has(targetId)) {
        return false
      }

      const nextActions = new Map(targetActionsInFlightRef.current)
      nextActions.set(targetId, action)
      targetActionsInFlightRef.current = nextActions
      setTargetActionsInFlight(nextActions)
      return true
    },
    []
  )

  const finishTargetAction = useCallback(
    (targetId: string): void => {
      const nextActions = new Map(targetActionsInFlightRef.current)
      nextActions.delete(targetId)
      targetActionsInFlightRef.current = nextActions
      if (mountedRef.current) {
        setTargetActionsInFlight(nextActions)
      }
    },
    [mountedRef]
  )

  const runConfirmedTargetAction = async (
    pendingTarget: PendingTargetAction | null,
    action: SshTargetBusyAction,
    operation: (targetId: string) => Promise<void>,
    clearPendingTarget: () => void
  ): Promise<void> => {
    if (!pendingTarget || !beginTargetAction(pendingTarget.id, action)) {
      return
    }

    const targetId = pendingTarget.id
    try {
      await operation(targetId)
      if (mountedRef.current) {
        clearPendingTarget()
      }
    } finally {
      finishTargetAction(targetId)
    }
  }

  const runBulkRemove = async (): Promise<void> => {
    if (!pendingBulk || bulkProgress !== null) {
      return
    }
    // Remove serially because each operation rewrites the same store and tears down host PTYs.
    const claimed = pendingBulk.targets.filter((target) => beginTargetAction(target.id, 'remove'))
    const result: SshBulkRemoveResult = { removed: [], failed: [] }
    const remove = removeQuietly ?? onRemove
    try {
      for (const [index, target] of claimed.entries()) {
        if (mountedRef.current) {
          setBulkProgress(index + 1)
        }
        try {
          await remove(target.id)
          result.removed.push(target)
        } catch (err) {
          result.failed.push({ target, error: err })
        } finally {
          finishTargetAction(target.id)
        }
      }
    } finally {
      if (mountedRef.current) {
        setBulkProgress(null)
        setPendingBulk(null)
      }
    }
    await onBulkRemoveFinished?.(result)
  }

  const pendingRemoveIsBusy =
    pendingRemove !== null && targetActionsInFlight.get(pendingRemove.id) === 'remove'
  const actions: SshTargetDestructiveActionsRenderProps = {
    busyActionForTarget: (targetId) => targetActionsInFlight.get(targetId),
    requestRemove: (target) => {
      if (!targetActionsInFlightRef.current.has(target.id)) {
        setPendingRemove(target)
      }
    },
    requestBulkRemove: (request) => {
      const targets = request.targets.filter(
        (target) => !targetActionsInFlightRef.current.has(target.id)
      )
      if (targets.length > 0 && bulkProgress === null) {
        setPendingBulk({ ...request, targets })
      }
    }
  }
  const bulkCount = pendingBulk?.targets.length ?? 0

  return (
    <>
      {children(actions)}

      <SshDestructiveActionDialog
        open={!!pendingRemove}
        title={t(
          'auto.components.settings.SshTargetDestructiveActions.916f480036',
          'Remove SSH target'
        )}
        description={t(
          'auto.components.settings.SshTargetDestructiveActions.3bb0cf0ee4',
          'This will remove the target and end any active remote terminals.'
        )}
        targetLabel={pendingRemove?.label}
        actionLabel={t('auto.components.settings.SshTargetDestructiveActions.remove', 'Remove')}
        busyLabel={t('auto.components.settings.SshTargetDestructiveActions.removing', 'Removing')}
        isBusy={pendingRemoveIsBusy}
        preview={
          <AutomationRemovalPreviewList
            automations={removePreview.automations}
            loading={removePreview.loading}
            error={removePreview.error}
          />
        }
        onOpenChange={(open) => {
          if (pendingRemoveIsBusy) {
            return
          }
          if (!open) {
            setPendingRemove(null)
          }
        }}
        onConfirm={() =>
          runConfirmedTargetAction(pendingRemove, 'remove', onRemove, () => setPendingRemove(null))
        }
      />

      <SshDestructiveActionDialog
        open={!!pendingBulk}
        title={
          bulkCount === 1
            ? t(
                'auto.components.settings.SshTargetDestructiveActions.bulkTitleSingular',
                'Remove {{count}} SSH host?',
                { count: bulkCount }
              )
            : t(
                'auto.components.settings.SshTargetDestructiveActions.bulkTitlePlural',
                'Remove {{count}} SSH hosts?',
                { count: bulkCount }
              )
        }
        description={t(
          'auto.components.settings.SshTargetDestructiveActions.bulkDescription',
          'Removed hosts disappear from host pickers in workspaces, automations and the sidebar. Your ~/.ssh/config is not changed, and later syncs won’t bring them back.'
        )}
        targetLabels={pendingBulk?.targets.map((target) => target.label)}
        notice={
          !pendingBulk || pendingBulk.connectedCount === 0
            ? undefined
            : pendingBulk.connectedCount === 1
              ? t(
                  'auto.components.settings.SshTargetDestructiveActions.bulkConnectedSingular',
                  '{{count}} host is connected. Its remote terminals will be closed.',
                  { count: 1 }
                )
              : t(
                  'auto.components.settings.SshTargetDestructiveActions.bulkConnectedPlural',
                  '{{count}} hosts are connected. Their remote terminals will be closed.',
                  { count: pendingBulk.connectedCount }
                )
        }
        preview={
          <AutomationRemovalPreviewList
            automations={bulkPreview.automations}
            loading={bulkPreview.loading}
            error={bulkPreview.error}
          />
        }
        actionLabel={t(
          'auto.components.settings.SshTargetDestructiveActions.bulkAction',
          'Remove {{count}}',
          { count: bulkCount }
        )}
        busyLabel={t(
          'auto.components.settings.SshTargetDestructiveActions.bulkProgress',
          'Removing {{done}} of {{count}}…',
          { done: bulkProgress ?? 0, count: bulkCount }
        )}
        isBusy={bulkProgress !== null}
        onOpenChange={(open) => {
          if (!open && bulkProgress === null) {
            setPendingBulk(null)
          }
        }}
        onConfirm={runBulkRemove}
      />
    </>
  )
}
