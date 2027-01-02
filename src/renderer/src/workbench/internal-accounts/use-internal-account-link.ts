import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import type { InternalAccountLinkStatus } from '../../../../shared/workbench/internal-account-link'
import { modelConnectionCall } from '../agent-model-connection/model-connection-data'

const linkFailures: Partial<Record<InternalAccountLinkStatus, string>> = {
  'proxy-auth-failed': '代理认证失败，请检查代理账号和密码后重试。',
  'axodendron-session-missing': '当前 W3 会话无法授权建木，请在内网账户中重新登录 W3。',
  'axodendron-certificate-rejected': '无法连接建木网关，请检查内网连接后重试。',
  'axodendron-rollback-failed': '建木会话恢复失败，请在内网账户中退出并重新登录 W3。',
  'w3-unconfirmed': '无法确认 W3 登录，请检查内网连接后重试。',
  'w3-failed': '请先在「内网账户」登录 W3。',
  'axodendron-timeout': '建木授权超时，请检查内网连接和 W3 登录状态后重试。',
  'identity-unconfirmed': '无法确认建木与 W3 是同一人，请在内网账户中退出并重新登录 W3。',
  cancelled: '已取消建木授权。'
}

const linkProgress: Partial<Record<InternalAccountLinkStatus, string>> = {
  w3: '正在确认 W3 登录…',
  'axodendron-startup': '正在恢复建木会话…',
  'axodendron-builtin': '正在使用 W3 账户获取建木授权…'
}

export async function authorizeJianmu(): Promise<string | null> {
  const result = await modelConnectionCall((api) => api.startInternalAccountLink())
  if (result.ok && result.value === 'signed-in') {
    return null
  }
  return (
    (result.ok && linkFailures[result.value]) ||
    '建木授权失败，请检查内网连接和建木访问权限后重试。'
  )
}

// A valid SSO session alone does not mean the account has a usable model key.
export async function authorizeFirstLaunchModels(retry: boolean): Promise<string | null> {
  const failure = await authorizeJianmu()
  if (failure) {
    return failure
  }
  let result = await modelConnectionCall((api) => api.list())
  if (retry && result.ok && !result.value.providers.some((p) => p.builtIn === 'ready')) {
    for (const provider of result.value.providers) {
      if (provider.builtIn === 'failed') {
        await modelConnectionCall((api) => api.retryProviderKey(provider.id))
      }
    }
    result = await modelConnectionCall((api) => api.list())
  }
  if (result.ok && result.value.providers.some((p) => p.builtIn === 'ready')) {
    return null
  }
  return '建木已登录，暂未获取模型密钥。请重试或在设置中检查模型提供商权限。'
}

export function useInternalAccountLink() {
  const [status, setStatus] = useState<InternalAccountLinkStatus | null>(null)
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

  async function cancel() {
    const result = await modelConnectionCall((connection) => connection.cancelInternalAccountLink())
    if (!result.ok) {
      toast.error('未能取消，请重试。')
    }
  }

  const progress = status ? linkProgress[status] : undefined
  return { cancel, pending: Boolean(progress), progress }
}
