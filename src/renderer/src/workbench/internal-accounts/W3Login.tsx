import { authorizeFirstLaunchModels, useInternalAccountLink } from './use-internal-account-link'
import { notifyModelConnectionChange } from '../agent-model-connection/model-connection-data'
import { useCallback, useState, useEffect } from 'react'
import { ShieldCheck, LogIn, RefreshCw, Loader2, ArrowUpRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  AccountAvatar,
  AccountSignOutDialog
} from '@/components/settings/accounts/AccountSessionCards'
import { useW3AccountStatus } from '@/components/settings/accounts/w3/use-w3-account-status'
export function W3Login({
  firstLaunch = false,
  onPendingChange
}: {
  firstLaunch?: boolean
  onPendingChange?: (pending: boolean) => void
}) {
  const link = useInternalAccountLink()
  const [linking, setLinking] = useState(false)
  const [result, setResult] = useState<string | null | undefined>(undefined)
  const authorize = useCallback((retry = false) => {
    setLinking(true)
    void authorizeFirstLaunchModels(retry).then((failure) => {
      setResult(failure)
      setLinking(false)
      notifyModelConnectionChange()
    })
  }, [])
  const w3 = useW3AccountStatus(firstLaunch ? authorize : undefined)
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  const status = w3.status
  const pending = linking || status?.state === 'login-pending' || status?.state === 'sync-pending'
  useEffect(() => {
    onPendingChange?.(pending)
    return () => onPendingChange?.(false)
  }, [onPendingChange, pending])
  return (
    <div className="grid min-h-full grid-rows-[1fr_auto_3fr]">
      <div className="row-start-2 mx-auto w-full max-w-[520px] rounded-xl border border-border bg-card p-6 shadow-xs">
        {!status || pending ? (
          <div className="flex flex-col items-center gap-4 text-center">
            <Loader2 className="size-7 animate-spin text-primary" />
            <h3 className="text-lg font-semibold">
              {linking
                ? (link.progress ?? '正在授权建木…')
                : !status
                  ? '正在检查登录状态…'
                  : status.state === 'login-pending'
                    ? '请在登录窗口完成 W3 授权'
                    : '正在从系统浏览器复用登录…'}
            </h3>
            {pending && (
              <Button
                variant="outline"
                onClick={() => {
                  void (linking ? link.cancel() : w3.cancel())
                }}
              >
                {linking ? '取消授权' : '取消登录'}
              </Button>
            )}
          </div>
        ) : status.state === 'signed-in' ? (
          <>
            <div className="flex items-center gap-3">
              <AccountAvatar initial={Array.from(status.identity?.displayName || 'W')[0]} />
              <div className="flex-1">
                <strong>{status.identity?.displayName || 'W3 账户'}</strong>{' '}
                <span className="text-xs text-primary">已登录</span>
                {status.identity?.employeeNo && (
                  <p className="text-sm text-muted-foreground">工号 {status.identity.employeeNo}</p>
                )}
              </div>
              <Button variant="outline" onClick={() => setConfirm(true)}>
                退出登录
              </Button>
            </div>
            {result !== undefined && (
              <div role="status" className="mt-4 flex items-center justify-between gap-2 text-sm">
                {result ?? '建木模型提供商已授权'}
                {result && (
                  <Button variant="outline" onClick={() => authorize(true)}>
                    重试授权
                  </Button>
                )}
              </div>
            )}
            <button
              className="mt-5 flex w-full items-center justify-between border-t pt-4 text-sm"
              onClick={() => void w3.openHome()}
            >
              打开 W3 首页 <ArrowUpRight className="size-4" />
            </button>
            <AccountSignOutDialog
              open={confirm}
              busy={busy}
              title="退出 W3 登录？"
              description="当前档案的 W3 和建木会话将一并退出，已写入的智能体配置会保留。"
              cancel="取消"
              confirm={{
                label: '退出登录',
                run: () => {
                  setResult(undefined)
                  setBusy(true)
                  void w3.signOut().finally(() => {
                    setBusy(false)
                    setConfirm(false)
                  })
                }
              }}
              onOpenChange={setConfirm}
            />
          </>
        ) : status.state === 'failed' && status.reason === 'sign-out-failed' ? (
          <div className="flex items-center justify-between gap-2">
            <span role="alert">未能完全退出，请重试。</span>
            <Button
              disabled={busy}
              onClick={() => {
                setBusy(true)
                void w3.signOut().finally(() => setBusy(false))
              }}
            >
              重试退出
            </Button>
          </div>
        ) : (
          <div className="flex flex-col items-center text-center">
            <div className="grid size-14 place-items-center rounded-2xl bg-primary/10 text-primary">
              <ShieldCheck className="size-7" />
            </div>
            <h3 className="mt-4 text-lg font-semibold">欢迎回来</h3>
            <p className="mt-2 max-w-[380px] text-sm leading-6 text-muted-foreground">
              {firstLaunch
                ? '登录后将使用此 W3 账户访问内网站点，并自动授权建木模型提供商。'
                : '登录一次，访问内网站点和配置建木时都将使用此 W3 账户。'}
            </p>
            {(status.state === 'unavailable' ||
              (status.state === 'failed' && status.reason !== 'cancelled')) && (
              <p role="alert" className="mt-2 text-sm text-destructive">
                {status.state === 'failed' && status.reason === 'proxy-auth-failed'
                  ? '代理认证失败，请检查代理账号和密码后重试。'
                  : '未能确认 W3 登录状态，请检查网络后重试。'}
              </p>
            )}
            <Button
              size="lg"
              className="mt-6 w-full max-w-[240px]"
              onClick={() => {
                void w3.sync()
              }}
            >
              <RefreshCw />
              从系统浏览器复用登录
            </Button>
            <Button
              className="mt-2"
              variant="ghost"
              size="sm"
              onClick={() => {
                void w3.start()
              }}
            >
              <LogIn />
              使用华为 W3 登录
            </Button>
            <p className="mt-4 text-xs text-muted-foreground">是否免密取决于 W3 会话与企业策略。</p>
          </div>
        )}
      </div>
    </div>
  )
}
