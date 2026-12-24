import { useEffect, useState, type ReactNode } from 'react'
import { ArrowUpRight, Check, CircleAlert, CircleHelp, Loader2, LogIn, LogOut } from 'lucide-react'
import {
  AccountAvatar,
  AccountSignOutDialog
} from '@/components/settings/accounts/AccountSessionCards'
import { useW3AccountStatus } from '@/components/settings/accounts/w3/use-w3-account-status'
import { SettingsRow } from '@/components/settings/form-controls/SettingsFormControls'
import { SettingsGroup } from '@/components/settings/section-layout/SettingsGroup'
import { SettingsSection } from '@/components/settings/section-layout/SettingsSection'
import type { SettingsSearchEntry } from '@/components/settings/search/settings-search'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import type { W3FailureReason } from '../../../../shared/w3-account'
import type { InternalAccountLinkStatus } from '../../../../shared/workbench/internal-account-link'
import {
  AXODENDRON_ACCOUNT_ROW_ID,
  INTERNAL_ACCOUNTS_DESCRIPTION,
  INTERNAL_ACCOUNTS_SECTION_ID,
  INTERNAL_ACCOUNTS_TITLE,
  W3_ACCOUNT_ROW_ID
} from './internal-account-settings'
import { modelConnectionCall } from '../agent-model-connection/model-connection-data'
import { useAxodendronAccount } from './use-axodendron-account'
import { useInternalAccountLink } from './use-internal-account-link'

const w3Failures: Record<Exclude<W3FailureReason, 'cancelled'>, string> = {
  'not-configured': 'W3 登录尚未配置，请联系管理员。',
  'open-failed': '无法打开 W3 登录窗口，请重试。',
  timeout: 'W3 登录超时，请重试。',
  'login-failed': '未能完成 W3 登录，请重试。',
  'account-parse-failed': '未能确认 W3 登录人，请重新登录。',
  'sync-failed': 'W3 免密登录不可用，请重试或手动登录。',
  'sign-out-failed': '未能退出 W3，请重试退出。'
}

function AccountNotice({
  kind,
  children,
  action
}: {
  kind: 'progress' | 'unconfirmed' | 'error'
  children: ReactNode
  action?: ReactNode
}) {
  const Icon = kind === 'progress' ? Loader2 : kind === 'error' ? CircleAlert : CircleHelp
  return (
    <div className="flex min-h-10 flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-border bg-muted/40 px-3 py-2">
      <p
        role={kind === 'error' ? 'alert' : 'status'}
        className="flex min-w-0 flex-1 basis-36 items-start gap-2 text-sm text-foreground"
      >
        <Icon
          aria-hidden="true"
          className={
            kind === 'progress'
              ? 'mt-0.5 size-4 shrink-0 animate-spin text-muted-foreground motion-reduce:animate-none'
              : kind === 'error'
                ? 'mt-0.5 size-4 shrink-0 text-destructive'
                : 'mt-0.5 size-4 shrink-0 text-muted-foreground'
          }
        />
        <span>{children}</span>
      </p>
      {action}
    </div>
  )
}

function AccountRow({
  id,
  label,
  description,
  identity,
  signedOut,
  actions
}: {
  id: string
  label: string
  description: string
  identity?: { name: string; detail?: string }
  signedOut: boolean
  actions?: ReactNode
}) {
  return (
    <SettingsRow
      id={id}
      label={
        identity ? (
          <span className="flex items-center gap-4">
            <AccountAvatar initial={Array.from(identity.name)[0]} />
            <span className="min-w-0 space-y-1">
              <span className="flex flex-wrap items-center gap-1.5">
                <span>{label}</span>
                <Badge variant="success">
                  <Check />
                  已登录
                </Badge>
              </span>
              <span className="block text-xs font-normal text-muted-foreground">
                {identity.name || '未获取用户资料'}
                {identity.detail ? ` · ${identity.detail}` : ''}
              </span>
            </span>
          </span>
        ) : (
          label
        )
      }
      labelAccessory={signedOut ? <Badge variant="compactMuted">未登录</Badge> : undefined}
      description={identity ? undefined : description}
      className={identity ? 'py-3' : undefined}
      control={actions && <div className="flex flex-wrap items-center gap-1">{actions}</div>}
    />
  )
}

function SignedInActions({
  account,
  openHome,
  signOut
}: {
  account: string
  openHome(): void
  signOut(): void
}) {
  return (
    <>
      <Button size="sm" variant="ghost" aria-label={`打开首页（${account}）`} onClick={openHome}>
        打开首页
        <ArrowUpRight />
      </Button>
      <Button
        size="sm"
        variant="ghost-muted"
        aria-label={`退出登录（${account}）`}
        onClick={signOut}
      >
        <LogOut />
        退出登录
      </Button>
    </>
  )
}

const linkFailures: Partial<Record<InternalAccountLinkStatus, string>> = {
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

export function InternalAccountsSettings({
  searchEntries
}: {
  searchEntries: SettingsSearchEntry[]
}) {
  const w3 = useW3AccountStatus()
  const axodendron = useAxodendronAccount()
  const link = useInternalAccountLink()
  const [signOut, setSignOut] = useState<'w3' | 'axodendron' | null>(null)
  const [signingOut, setSigningOut] = useState(false)
  const w3Status = w3.status
  const axodendronStatus = axodendron.status
  const [conflict, setConflict] = useState<{
    w3: typeof w3Status
    axodendron: typeof axodendronStatus
  } | null>(null)
  const refreshW3 = w3.refresh
  useEffect(() => {
    if (link.status === 'w3-unconfirmed') {
      void refreshW3()
    }
  }, [link.status, refreshW3])
  useEffect(() => {
    if (w3Status?.state !== 'signed-in' || axodendronStatus?.kind !== 'signed-in') {
      return
    }
    let current = true
    void modelConnectionCall((api) => api.internalAccountIdentityConflict()).then((result) => {
      if (current) {
        setConflict(
          result.ok && result.value ? { w3: w3Status, axodendron: axodendronStatus } : null
        )
      }
    })
    return () => {
      current = false
    }
  }, [w3Status, axodendronStatus])
  const w3Failure =
    w3Status?.state === 'failed' && w3Status.reason !== 'cancelled' ? w3Status.reason : null
  const canSignInToW3 =
    w3Status?.state === 'signed-out' ||
    (w3Status?.state === 'failed' &&
      w3Failure !== 'sign-out-failed' &&
      w3Failure !== 'not-configured')
  const w3Pending = w3Status?.state === 'login-pending' || w3Status?.state === 'sync-pending'
  const axodendronUnknown = axodendronStatus?.kind === 'unavailable'
  const axodendronSignedOut = axodendronStatus?.kind === 'signed-out'
  const w3SignedIn = w3Status?.state === 'signed-in'
  const canLink =
    link.status !== null &&
    !link.pending &&
    !w3Pending &&
    !axodendron.busy &&
    !signOut &&
    ((canSignInToW3 && axodendronStatus?.kind === 'signed-in') ||
      (axodendronSignedOut && (canSignInToW3 || w3SignedIn)))
  const linkFailure =
    link.status &&
    !(link.status.startsWith('w3-') ? w3SignedIn : axodendronStatus?.kind === 'signed-in')
      ? linkFailures[link.status]
      : undefined
  const signOutAccount = signOut === 'w3' ? 'W3' : '建木'

  async function confirmSignOut() {
    if (!signOut || signingOut) {
      return
    }
    setSigningOut(true)
    try {
      await (signOut === 'w3' ? w3.signOut() : axodendron.signOut())
    } finally {
      setSigningOut(false)
      setSignOut(null)
    }
  }

  return (
    <SettingsSection
      id={INTERNAL_ACCOUNTS_SECTION_ID}
      title={INTERNAL_ACCOUNTS_TITLE}
      description={INTERNAL_ACCOUNTS_DESCRIPTION}
      searchEntries={searchEntries}
      headerAction={
        canLink && (
          <Button size="sm" onClick={() => void link.start()}>
            <LogIn />
            一键登录
          </Button>
        )
      }
    >
      <div className="space-y-3" lang="zh">
        <SettingsGroup>
          <AccountRow
            id={W3_ACCOUNT_ROW_ID}
            label="W3 账户"
            description="内网浏览与团队服务"
            identity={
              w3Status?.state === 'signed-in'
                ? {
                    name: w3Status.identity?.displayName || '',
                    detail: w3Status.identity?.employeeNo
                      ? `工号 ${w3Status.identity.employeeNo}`
                      : undefined
                  }
                : undefined
            }
            signedOut={
              w3Status?.state === 'signed-out' ||
              (w3Status?.state === 'failed' && w3Status.reason === 'cancelled')
            }
            actions={
              link.pending ? undefined : w3Status?.state === 'signed-in' ? (
                <SignedInActions
                  account="W3"
                  openHome={() => void w3.openHome()}
                  signOut={() => setSignOut('w3')}
                />
              ) : canSignInToW3 ? (
                <Button
                  size="sm"
                  variant="outline"
                  aria-label="手动登录（W3）"
                  onClick={() => void w3.start()}
                >
                  手动登录
                </Button>
              ) : undefined
            }
          />
          <AccountRow
            id={AXODENDRON_ACCOUNT_ROW_ID}
            label="建木账户"
            description="内置模型提供商的个人密钥"
            identity={
              axodendronStatus?.kind === 'signed-in' ? { name: axodendronStatus.name } : undefined
            }
            signedOut={axodendronStatus?.kind === 'signed-out' && axodendron.busy !== 'login'}
            actions={
              link.pending ? undefined : axodendronStatus?.kind === 'signed-in' ? (
                <SignedInActions
                  account="建木"
                  openHome={() => void axodendron.openHome()}
                  signOut={() => setSignOut('axodendron')}
                />
              ) : axodendronStatus?.kind === 'signed-out' ? (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={axodendron.busy !== null}
                  aria-label="手动登录（建木）"
                  onClick={() => void axodendron.start()}
                >
                  手动登录
                </Button>
              ) : undefined
            }
          />
        </SettingsGroup>
        <div className="space-y-2" aria-label="账户提示">
          {conflict?.w3 === w3Status && conflict?.axodendron === axodendronStatus && (
            <AccountNotice kind="error">W3 和建木当前登录的不是同一人。</AccountNotice>
          )}
          {link.pending && (
            <AccountNotice
              kind="progress"
              action={
                <Button size="sm" variant="ghost" onClick={() => void link.cancel()}>
                  取消
                </Button>
              }
            >
              {link.status === 'w3'
                ? '正在确认 W3 登录…'
                : link.status === 'axodendron-startup'
                  ? '正在从系统浏览器复用建木登录…'
                  : link.status === 'axodendron-chrome'
                    ? '正在确认建木登录…'
                    : link.status === 'axodendron-builtin'
                      ? '系统 Chrome 未完成登录，正在尝试内置登录…'
                      : link.status === 'axodendron-manual'
                        ? '自动登录未完成，请在建木窗口登录…'
                        : '正在完成建木登录…'}
            </AccountNotice>
          )}
          {!link.pending && linkFailure && (
            <AccountNotice kind="error">{linkFailure}</AccountNotice>
          )}
          {!w3Status && <AccountNotice kind="progress">正在确认 W3 登录…</AccountNotice>}
          {w3Status?.state === 'unavailable' && (
            <AccountNotice
              kind="unconfirmed"
              action={
                <Button
                  size="sm"
                  variant="outline"
                  aria-label="重试确认 W3 登录"
                  onClick={() => void w3.refresh()}
                >
                  重试确认
                </Button>
              }
            >
              W3 登录暂未确认。
            </AccountNotice>
          )}
          {w3Pending && !link.pending && (
            <AccountNotice
              kind="progress"
              action={
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label="取消 W3 登录"
                  onClick={() => void w3.cancel()}
                >
                  取消
                </Button>
              }
            >
              {w3Status.state === 'sync-pending'
                ? '正在从系统浏览器复用 W3 登录…'
                : '在 W3 官方窗口完成登录。'}
            </AccountNotice>
          )}
          {w3Failure && (
            <AccountNotice
              kind="error"
              action={
                w3Failure === 'sign-out-failed' ? (
                  <Button size="sm" variant="outline" onClick={() => setSignOut('w3')}>
                    重试退出
                  </Button>
                ) : undefined
              }
            >
              {w3Failures[w3Failure]}
            </AccountNotice>
          )}
          {w3Status?.state === 'unconfigured' && (
            <AccountNotice kind="unconfirmed">{w3Failures['not-configured']}</AccountNotice>
          )}
          {(!axodendronStatus || axodendron.busy === 'refresh') && (
            <AccountNotice kind="progress">正在确认建木登录…</AccountNotice>
          )}
          {axodendron.busy === 'login' && (
            <AccountNotice
              kind="progress"
              action={
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label="取消建木登录"
                  onClick={() => void axodendron.cancel()}
                >
                  取消
                </Button>
              }
            >
              在建木官方窗口完成登录。
            </AccountNotice>
          )}
          {axodendronUnknown && !axodendron.busy && (
            <AccountNotice
              kind={axodendron.notice ? 'error' : 'unconfirmed'}
              action={
                <Button
                  size="sm"
                  variant="outline"
                  aria-label="重试确认建木登录"
                  onClick={() => void axodendron.refresh()}
                >
                  重试确认
                </Button>
              }
            >
              {axodendron.notice ?? '建木登录暂未确认。'}
            </AccountNotice>
          )}
          {axodendron.notice && !axodendronUnknown && (
            <AccountNotice kind="error">{axodendron.notice}</AccountNotice>
          )}
        </div>
        <AccountSignOutDialog
          open={signOut !== null}
          busy={signingOut}
          title={`退出 ${signOutAccount} 登录？`}
          description={
            signOut === 'w3'
              ? '只退出当前档案的 W3，内网页面可能需要重新登录。建木不受影响。'
              : '只退出当前档案的建木。W3 及已接入的智能体不受影响。'
          }
          cancel="取消"
          confirm={{ label: '退出登录', run: () => void confirmSignOut() }}
          onOpenChange={(open) => {
            if (!open) {
              setSignOut(null)
            }
          }}
        />
      </div>
    </SettingsSection>
  )
}
