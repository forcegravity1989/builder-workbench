import { useState, useRef, useEffect, useEffectEvent } from 'react'
import { ShieldCheck, LogIn, RefreshCw, Loader2, ArrowUpRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  AccountAvatar,
  AccountSignOutDialog
} from '@/components/settings/accounts/AccountSessionCards'
import { useW3AccountStatus } from '@/components/settings/accounts/w3/use-w3-account-status'
import { useInternalAccountLink } from '../internal-accounts/use-internal-account-link'
import { useAxodendronAccount } from '../internal-accounts/use-axodendron-account'

export function W3Login({ onPendingChange }: { onPendingChange: (pending: boolean) => void }) {
  const w3 = useW3AccountStatus()
  const link = useInternalAccountLink()
  const jianmu = useAxodendronAccount()
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  const manual = useRef(false)
  const status = w3.status
  const completeLogin = useEffectEvent(() => void link.start())
  // Only the manual login started on this screen can continue into the shared account link.
  useEffect(() => {
    if (!manual.current || !status) {
      return
    }
    if (status.state === 'signed-in') {
      manual.current = false
      completeLogin()
    } else if (status.state !== 'login-pending' && status.state !== 'sync-pending') {
      manual.current = false
    }
  }, [status])
  const pending =
    link.pending || status?.state === 'login-pending' || status?.state === 'sync-pending'
  useEffect(() => {
    onPendingChange(pending)
    return () => onPendingChange(false)
  }, [onPendingChange, pending])
  return (
    <div className="grid min-h-full grid-rows-[1fr_auto_3fr]">
      <div className="row-start-2 mx-auto w-full max-w-[520px] rounded-xl border border-border bg-card p-6 shadow-xs">
        {!status || pending ? (
          <div className="flex flex-col items-center gap-4 text-center">
            <Loader2 className="size-7 animate-spin text-primary" />
            <h3 className="text-lg font-semibold">
              {!status
                ? '正在检查登录状态…'
                : link.status === 'jianmu'
                  ? '正在同步建木账户…'
                  : status.state === 'login-pending'
                    ? '请在登录窗口完成 W3 授权'
                    : '正在从系统浏览器复用登录…'}
            </h3>
            {pending && (
              <Button
                variant="outline"
                onClick={() => {
                  manual.current = false
                  void (link.pending ? link.cancel() : w3.cancel())
                }}
              >
                取消登录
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
            <button
              className="mt-5 flex w-full items-center justify-between border-t pt-4 text-sm"
              onClick={() => void w3.openHome()}
            >
              打开 W3 首页 <ArrowUpRight className="size-4" />
            </button>
            {link.status === 'identity-unconfirmed' ? (
              <p role="alert" className="mt-2 text-sm text-destructive">
                无法确认 W3 和建木账户一致，请在设置中核对账户。
              </p>
            ) : (
              jianmu.status &&
              jianmu.status.kind !== 'signed-in' && (
                <Button variant="link" className="mt-2" onClick={() => void link.start()}>
                  建木未同步，重试同步
                </Button>
              )
            )}
            <AccountSignOutDialog
              open={confirm}
              busy={busy}
              title="退出 W3 登录？"
              description="只退出当前档案的 W3，内网页面可能需要重新登录。建木不受影响。"
              cancel="取消"
              confirm={{
                label: '退出登录',
                run: () => {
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
        ) : (
          <div className="flex flex-col items-center text-center">
            <div className="grid size-14 place-items-center rounded-2xl bg-primary/10 text-primary">
              <ShieldCheck className="size-7" />
            </div>
            <h3 className="mt-4 text-lg font-semibold">欢迎回来</h3>
            <p className="mt-2 max-w-[380px] text-sm leading-6 text-muted-foreground">
              使用你的 W3 账户登录。内置浏览器中的内网站点将复用此登录。
            </p>
            {(status.state === 'unavailable' ||
              (status.state === 'failed' && status.reason !== 'cancelled') ||
              link.status?.startsWith('w3-')) && (
              <p role="alert" className="mt-2 text-sm text-destructive">
                未能确认 W3 登录状态，请检查网络后重试。
              </p>
            )}
            <Button
              size="lg"
              className="mt-6 w-full max-w-[240px]"
              onClick={() => void link.start()}
            >
              <RefreshCw />
              从系统浏览器复用登录
            </Button>
            <Button
              className="mt-2"
              variant="ghost"
              size="sm"
              onClick={() => {
                manual.current = true
                void w3.start()
              }}
            >
              <LogIn />
              使用华为 W3 登录
            </Button>
            <p className="mt-4 text-xs text-muted-foreground">
              无需输入账号密码。是否免密取决于 W3 会话与企业策略。
            </p>
          </div>
        )}
      </div>
    </div>
  )
}
