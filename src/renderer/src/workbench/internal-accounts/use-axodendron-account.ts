import { useRef, useState, useSyncExternalStore } from 'react'
import { toast } from 'sonner'
import type { AxodendronAccountStatus } from '../../../../shared/workbench/agent-model-connection'
import {
  modelConnectionCall,
  notifyModelConnectionChange
} from '../agent-model-connection/model-connection-data'

let snapshot: AxodendronAccountStatus | null = null
let observing = false
const observers = new Set<() => void>()

function publish(status: AxodendronAccountStatus): void {
  snapshot = status
  for (const notify of observers) {
    notify()
  }
}

function subscribe(notify: () => void): () => void {
  observers.add(notify)
  const api = window.api?.agentModelConnection
  if (api && !observing) {
    observing = true
    let received = false
    api.onAxodendronStatusChanged((next) => {
      received = true
      publish(next)
    })
    void modelConnectionCall((current) => current.axodendronStatus()).then((result) => {
      if (!received) {
        publish(result.ok ? result.value : { kind: 'unavailable' })
      }
    })
  }
  return () => observers.delete(notify)
}

export function useAxodendronAccount() {
  const status = useSyncExternalStore(subscribe, () => snapshot)
  const [busy, setBusy] = useState<'login' | 'refresh' | 'logout' | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const operation = useRef(false)

  async function run(kind: NonNullable<typeof busy>, fn: () => Promise<void>) {
    if (operation.current) {
      return
    }
    operation.current = true
    setBusy(kind)
    setNotice(null)
    try {
      await fn()
    } finally {
      operation.current = false
      setBusy(null)
    }
  }

  const refresh = () =>
    run('refresh', async () => {
      const result = await modelConnectionCall((api) => api.axodendronRefresh())
      if (result.ok) {
        publish(result.value)
      } else {
        publish({ kind: 'unavailable' })
      }
    })

  const start = () =>
    run('login', async () => {
      const result = await modelConnectionCall((api) => api.axodendronSignIn())
      if (result.ok && result.value.kind === 'signed-in') {
        publish(result.value)
        toast.success('建木已登录')
      } else if (result.ok && result.value.kind === 'cancelled') {
        toast.info('已取消建木登录')
      } else {
        setNotice('未能确认建木登录。请重新打开建木登录页。')
      }
      notifyModelConnectionChange()
    })

  async function cancel() {
    const result = await modelConnectionCall((api) => api.axodendronCancelSignIn())
    if (!result.ok) {
      toast.error('未能取消，请关闭建木登录窗口')
    }
  }

  const signOut = () =>
    run('logout', async () => {
      const result = await modelConnectionCall((api) => api.axodendronSignOut())
      if (result.ok && result.value.kind === 'signed-out') {
        publish(result.value)
        toast.success('已退出建木')
      } else {
        publish({ kind: 'unavailable' })
        setNotice('未能确认是否已退出建木，请重试确认。')
      }
      notifyModelConnectionChange()
    })

  async function openHome() {
    const result = await modelConnectionCall((api) => api.axodendronOpenWeb())
    if (result.ok && result.value.ok) {
      toast.success('已打开建木首页')
    } else if (result.ok && !result.value.ok && result.value.reason === 'not-signed-in') {
      toast.error('建木登录已失效，请重新登录')
    } else {
      toast.error('未能打开建木首页，请重试')
    }
  }

  return { status, busy, notice, refresh, start, cancel, signOut, openHome }
}
