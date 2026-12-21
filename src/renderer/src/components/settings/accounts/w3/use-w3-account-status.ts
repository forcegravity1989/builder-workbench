import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import type { W3AccountStatus } from '../../../../../../shared/w3-account'

export function useW3AccountStatus() {
  const [status, setStatus] = useState<W3AccountStatus | null>(null)
  const request = useRef({ sequence: 0 })
  const loggingIn = useRef(false)
  const api = window.api.w3Account

  const receive = useCallback((next: W3AccountStatus) => {
    setStatus(next)
    if (!loggingIn.current || next.state === 'login-pending' || next.state === 'sync-pending') {
      return
    }
    loggingIn.current = false
    if (next.state === 'signed-in') {
      toast.success('W3 已登录')
    }
    if (next.state === 'failed' && next.reason === 'cancelled') {
      toast.info('已取消 W3 登录')
    }
  }, [])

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
      toast.info('已取消 W3 登录')
    }
  }

  async function signOut() {
    const next = await update(() => api.signOut())
    if (next.state === 'signed-out') {
      toast.success('已退出 W3')
    }
  }

  async function openHome() {
    try {
      const result = await api.openWeb()
      if (result.ok) {
        toast.success('已打开 W3 首页')
      } else {
        toast.error('未能打开 W3 首页，请查看登录状态')
      }
      if (!result.ok && result.reason === 'not-signed-in') {
        void refresh()
      }
    } catch {
      toast.error('未能打开 W3 首页，请重试')
    }
  }

  return { status, start, sync, refresh, cancel, signOut, openHome }
}
