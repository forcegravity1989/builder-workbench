import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import type { W3AccountStatus } from '../../../../../../shared/w3-account'

export function useW3AccountStatus(onSignedIn?: () => void) {
  const [status, setStatus] = useState<W3AccountStatus | null>(null)
  const request = useRef({ sequence: 0 })
  const loggingIn = useRef(false)
  const api = window.api.w3Account
  const t = useTranslate()

  const receive = useCallback(
    (next: W3AccountStatus) => {
      setStatus(next)
      if (!loggingIn.current || next.state === 'login-pending' || next.state === 'sync-pending') {
        return
      }
      loggingIn.current = false
      if (next.state === 'signed-in') {
        onSignedIn?.()
        toast.success(t('auto.components.settings.w3Account.signedIn', 'W3 signed in.'))
      }
      if (next.state === 'failed' && next.reason === 'cancelled') {
        toast.info(t('auto.components.settings.w3Account.cancelled', 'W3 sign-in cancelled.'))
      }
    },
    [onSignedIn, t]
  )

  const update = useCallback(
    async (read: () => Promise<W3AccountStatus>) => {
      const attempt = ++request.current.sequence
      let next: W3AccountStatus
      try {
        next = await read()
      } catch {
        next = { state: 'unavailable' }
      }
      if (attempt === request.current.sequence) {
        receive(next)
      }
      return next
    },
    [receive]
  )

  const refresh = useCallback(() => update(() => api.status('settings')), [api, update])
  useEffect(() => {
    const requests = request.current
    const unsubscribe = api.onStatusChanged((next) => {
      requests.sequence++
      receive(next)
    })
    void refresh()
    return () => {
      requests.sequence++
      unsubscribe()
    }
  }, [api, receive, refresh])

  async function start() {
    loggingIn.current = true
    await update(async () => (await api.start()).status)
  }

  async function sync() {
    loggingIn.current = true
    await update(() => api.sync())
  }

  async function cancel() {
    loggingIn.current = false
    const next = await update(() => api.cancel())
    if (next.state === 'signed-out' || (next.state === 'failed' && next.reason === 'cancelled')) {
      toast.info(t('auto.components.settings.w3Account.cancelled', 'W3 sign-in cancelled.'))
    }
  }

  async function signOut() {
    const next = await update(() => api.signOut())
    if (next.state === 'signed-out') {
      toast.success(t('auto.components.settings.w3Account.signedOut', 'W3 signed out.'))
    }
  }

  async function openHome() {
    try {
      const result = await api.openWeb()
      if (result.ok) {
        toast.success(
          t('auto.components.settings.w3Account.homeOpened', 'Opened the W3 home page.')
        )
      } else {
        toast.error(
          t(
            'auto.components.settings.w3Account.homeNotSignedIn',
            'Could not open the W3 home page. Check the sign-in state.'
          )
        )
      }
      if (!result.ok && result.reason === 'not-signed-in') {
        void refresh()
      }
    } catch {
      toast.error(
        t(
          'auto.components.settings.w3Account.homeFailed',
          'Could not open the W3 home page. Try again.'
        )
      )
    }
  }

  return { status, start, sync, refresh, cancel, signOut, openHome }
}
