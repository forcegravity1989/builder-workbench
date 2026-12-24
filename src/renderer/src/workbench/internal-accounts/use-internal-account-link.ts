import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import type { W3AccountStatus } from '../../../../shared/w3-account'
import type { AxodendronAccountStatus } from '../../../../shared/workbench/agent-model-connection'
import type { InternalAccountLinkStatus } from '../../../../shared/workbench/internal-account-link'
import { modelConnectionCall } from '../agent-model-connection/model-connection-data'

export const linkFailures: Partial<Record<InternalAccountLinkStatus, string>> = {
  'axodendron-session-missing': '建木登录后没有生成可用会话，请重试或手动登录建木。',
  'axodendron-certificate-rejected': '建木网关连接失败，请重试或手动登录建木。',
  'axodendron-rollback-failed': '建木会话恢复失败，请打开建木账户确认状态后再重试。',
  'w3-unconfirmed': 'W3 登录暂未确认。请先重试确认。',
  'w3-failed': 'W3 免密登录未完成。请重试，或手动登录 W3。',
  'axodendron-unconfirmed': '建木登录暂未确认。请先重试确认。',
  'axodendron-failed': '建木免密登录未完成。请重试，或手动登录建木。',
  'axodendron-timeout': '建木免密登录超时。请重试，或手动登录建木。',
  'identity-unconfirmed': '无法确认建木和 W3 是同一人。请手动登录建木。'
}

const linkProgress: Partial<Record<InternalAccountLinkStatus, string>> = {
  w3: '正在确认 W3 登录…',
  'axodendron-startup': '正在从系统浏览器复用建木登录…',
  'axodendron-chrome': '正在确认建木登录…',
  'axodendron-builtin': '系统 Chrome 未完成登录，正在尝试内置登录…',
  'axodendron-manual': '自动登录未完成，请在建木窗口登录…'
}

export function useAccountConflict(
  w3: W3AccountStatus | null,
  axodendron: AxodendronAccountStatus | null
) {
  const [check, setCheck] = useState<{
    w3: W3AccountStatus
    axodendron: AxodendronAccountStatus
    conflict: boolean | null
  } | null>(null)
  useEffect(() => {
    if (w3?.state !== 'signed-in' || axodendron?.kind !== 'signed-in') {
      return
    }
    let current = true
    void modelConnectionCall((api) => api.internalAccountIdentityConflict()).then((result) => {
      if (current) {
        setCheck({ w3, axodendron, conflict: result.ok ? result.value : null })
      }
    })
    return () => {
      current = false
    }
  }, [w3, axodendron])
  return check?.w3 === w3 && check.axodendron === axodendron ? check.conflict : undefined
}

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

  async function start({ notifySuccess = true } = {}) {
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
      } else if (notifySuccess && result.value === 'signed-in') {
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

  const progress = status ? linkProgress[status] : undefined
  return { status, start, cancel, pending: Boolean(progress), progress }
}
