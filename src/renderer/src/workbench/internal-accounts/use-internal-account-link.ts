import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import type { InternalAccountLinkStatus } from '../../../../shared/workbench/internal-account-link'
import { modelConnectionCall } from '../agent-model-connection/model-connection-data'

export function useInternalAccountLink() {
  const [status, setStatus] = useState<InternalAccountLinkStatus | null>(null)
  const starting = useRef(false)
  const api = window.api?.agentModelConnection

  useEffect(() => {
    if (!api) {
      return
    }
    let current = true
    let received = false
    const unsubscribe = api.onInternalAccountLinkChanged((next) => {
      received = true
      setStatus(next)
    })
    void modelConnectionCall((connection) => connection.internalAccountLinkStatus()).then(
      (result) => {
        if (current && !received) {
          setStatus(result.ok ? result.value : null)
        }
      }
    )
    return () => {
      current = false
      unsubscribe()
    }
  }, [api])

  async function start() {
    if (starting.current) {
      return
    }
    starting.current = true
    try {
      const result = await modelConnectionCall((connection) =>
        connection.startInternalAccountLink()
      )
      if (!result.ok) {
        toast.error('无法开始一键登录，请重试。')
      } else if (result.value === 'signed-in') {
        toast.success('登录已完成')
      } else if (result.value === 'cancelled') {
        toast.info('已取消登录')
      }
    } finally {
      starting.current = false
    }
  }

  async function cancel() {
    const result = await modelConnectionCall((connection) => connection.cancelInternalAccountLink())
    if (!result.ok) {
      toast.error('未能取消，请重试。')
    }
  }

  return {
    status,
    start,
    cancel,
    pending:
      status === 'w3' ||
      status === 'axodendron-startup' ||
      status === 'axodendron-chrome' ||
      status === 'axodendron-builtin' ||
      status === 'axodendron-manual'
  }
}
