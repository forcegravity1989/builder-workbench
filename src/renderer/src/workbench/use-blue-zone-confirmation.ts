import { useCallback, useContext, useEffect, useRef } from 'react'
import { ConfirmationDialogContext } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import { useTranslate } from '@/i18n/use-translate'
import { isWorkbenchShell } from './is-workbench-shell'

/** Each approval belongs to one click. Never queue duplicate clicks or resume after navigation. */
export function useBlueZoneConfirmation(): (() => Promise<boolean>) | null {
  const confirm = useContext(ConfirmationDialogContext)
  const t = useTranslate()
  const pending = useRef<AbortController | null>(null)
  useEffect(() => () => pending.current?.abort(), [])

  const ask = useCallback(async () => {
    if (!confirm || pending.current) {
      return false
    }
    const controller = new AbortController()
    pending.current = controller
    try {
      const accepted = await confirm({
        surface: 'security',
        title: t('blueZone.title', 'Security warning and disclaimer'),
        description: t(
          'blueZone.warning',
          'This feature poses a security risk. We recommend using it in the Blue Zone.'
        ),
        details: t(
          'blueZone.disclaimer',
          'Only proceed if you are authorized. You are responsible for protecting any data you share.'
        ),
        confirmLabel: t('blueZone.confirm', 'Confirm'),
        cancelLabel: t('blueZone.cancel', 'Cancel'),
        initialFocus: 'cancel',
        ignoresOpeningGesture: 'buttons',
        signal: controller.signal
      })
      return accepted && !controller.signal.aborted
    } finally {
      pending.current = null
    }
  }, [confirm, t])
  return isWorkbenchShell() ? ask : null
}
