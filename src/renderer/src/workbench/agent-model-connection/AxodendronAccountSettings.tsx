import { useRef, useState, useSyncExternalStore } from 'react'
import { toast } from 'sonner'
import {
  AccountSignOutDialog,
  AccountWelcomeCard
} from '@/components/settings/accounts/AccountSessionCards'
import { AccountSignedInCards } from '@/components/settings/accounts/AccountSignedInCards'
import { Button } from '@/components/ui/button'
import type { AxodendronAccountStatus } from '../../../../shared/workbench/agent-model-connection'
import { modelConnectionCall, notifyModelConnectionChange } from './model-connection-data'

let accountStatus: AxodendronAccountStatus | null = null
let observingAccount = false
const accountObservers = new Set<() => void>()

function setStatus(value: AxodendronAccountStatus): void {
  accountStatus = value
  for (const listener of accountObservers) {
    listener()
  }
}

function subscribeToAccount(listener: () => void): () => void {
  accountObservers.add(listener)
  const api = window.api.agentModelConnection
  if (api && !observingAccount) {
    observingAccount = true
    let receivedUpdate = false
    api.onAxodendronStatusChanged((next) => {
      receivedUpdate = true
      setStatus(next)
    })
    void modelConnectionCall((api) => api.axodendronStatus()).then((result) => {
      if (!receivedUpdate) {
        setStatus(result.ok ? result.value : { kind: 'unavailable' })
      }
    })
  }
  return () => {
    accountObservers.delete(listener)
  }
}

export function AxodendronAccountSettings(): React.JSX.Element {
  const status = useSyncExternalStore(subscribeToAccount, () => accountStatus)
  const [waiting, setWaiting] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const [signOutOpen, setSignOutOpen] = useState(false)
  const [signingOut, setSigningOut] = useState(false)
  const operation = useRef(false)

  async function refresh(): Promise<void> {
    if (operation.current) {
      return
    }
    operation.current = true
    setRefreshing(true)
    const result = await modelConnectionCall((api) => api.axodendronRefresh())
    if (result.ok) {
      setStatus(result.value)
    }
    setRefreshing(false)
    operation.current = false
  }

  async function signIn(): Promise<void> {
    if (operation.current) {
      return
    }
    operation.current = true
    setWaiting(true)
    const id = toast.loading('等待建木确认登录…', { description: '请在建木官方页面完成登录。' })
    const result = await modelConnectionCall((api) => api.axodendronSignIn())
    const next = result.ok ? result.value : { kind: 'unavailable' as const }
    if (next.kind === 'signed-in') {
      setStatus(next)
    }
    setWaiting(false)
    setCancelling(false)
    operation.current = false
    if (next.kind === 'signed-in') {
      toast.success('已登录建木。', { id, description: undefined })
    } else if (next.kind === 'cancelled') {
      toast.info('已取消登录。', { id, description: undefined })
    } else {
      toast.error('未能登录建木。', { id, description: '请重新打开建木登录页重试。' })
    }
    notifyModelConnectionChange()
  }

  async function cancel(): Promise<void> {
    setCancelling(true)
    const result = await modelConnectionCall((api) => api.axodendronCancelSignIn())
    if (!result.ok) {
      setCancelling(false)
      toast.error('未能取消建木登录。', { description: '请重试，或关闭建木登录窗口。' })
    }
  }

  async function signOut(): Promise<void> {
    if (operation.current) {
      return
    }
    operation.current = true
    setSigningOut(true)
    const id = toast.loading('正在退出建木…')
    const result = await modelConnectionCall((api) => api.axodendronSignOut())
    if (result.ok) {
      setStatus(result.value)
      toast.success('已退出建木。', {
        id,
        description: '已接入的智能体未改动，可到「智能体」页解除或重新接入。'
      })
    } else {
      toast.error('未能退出建木。', { id, description: '请重试。' })
    }
    setSigningOut(false)
    setSignOutOpen(false)
    operation.current = false
    notifyModelConnectionChange()
  }

  const unconfirmed = status === null || status.kind === 'unavailable'

  return (
    <div className="mx-auto w-full max-w-[560px] space-y-3 py-4" lang="zh">
      {status?.kind === 'signed-in' ? (
        <AccountSignedInCards
          name={status.name}
          avatarInitial={Array.from(status.name)[0]}
          badge="已登录"
          signOut={{ label: '退出登录', run: () => setSignOutOpen(true) }}
          web={{
            label: '打开建木首页',
            description: 'ai.maas.gts.huawei.com · 在内置浏览器中使用此建木会话打开',
            opened: '已打开建木首页。',
            failed: '无法打开建木首页，请重试。',
            open: async () => {
              const result = await modelConnectionCall((api) => api.axodendronOpenWeb())
              if (result.ok) {
                if (result.value.ok) {
                  return undefined
                }
                if (result.value.reason === 'not-signed-in') {
                  return '建木登录已失效。请重新登录。'
                }
              }
              return '无法打开建木首页，请重试。'
            }
          }}
        />
      ) : (
        <>
          <AccountWelcomeCard
            title={unconfirmed ? '建木登录暂未确认' : '登录建木'}
            body="登录建木后，Monica 可为内置模型提供商读取你的个人 API 密钥。"
            reuse={{ label: '从系统浏览器复用登录' }}
            reuseTooltip="建木暂不支持从系统浏览器复用登录。请使用建木官方登录页。"
            manual={
              waiting
                ? { label: '取消登录', run: cancelling ? undefined : () => void cancel() }
                : { label: '打开建木登录页', run: refreshing ? undefined : () => void signIn() }
            }
          />
          {unconfirmed && !waiting && (
            <Button
              variant="outline"
              size="sm"
              disabled={refreshing}
              onClick={() => void refresh()}
            >
              {refreshing ? '正在重试…' : '重试'}
            </Button>
          )}
        </>
      )}
      <AccountSignOutDialog
        open={signOutOpen}
        busy={signingOut}
        onOpenChange={setSignOutOpen}
        title="退出建木登录？"
        description="只退出当前 Monica 档案中的建木账户，不会修改已接入的智能体。"
        cancel="取消"
        confirm={{ label: '退出登录', run: () => void signOut() }}
      />
    </div>
  )
}
