import { useEffect, useRef, useState } from 'react'
import { ArrowUpRight, Check, LogIn, LogOut } from 'lucide-react'
import { toast } from 'sonner'
import { AccountSignOutDialog } from '@/components/settings/accounts/AccountSessionCards'
import { SettingsRow } from '@/components/settings/form-controls/SettingsFormControls'
import { SettingsGroup } from '@/components/settings/section-layout/SettingsGroup'
import { SettingsSection } from '@/components/settings/section-layout/SettingsSection'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { DialogCancel } from '@/components/ui/dialog-parts'
import { AccountNotices } from './AccountNotices'
import {
  accounts,
  accountNames,
  advance,
  initialState,
  missingAccount,
  signedInPerson,
  type Account,
  type ScenarioId
} from './account-demo'

const descriptions = { w3: '内网浏览与团队服务', jianmu: '内置模型提供商的个人密钥' }
type Operation = { account: Account; kind: 'manual' | 'logout' }

function SignedInAvatar({ person }: { person: string }) {
  return (
    <span aria-hidden="true" className="relative shrink-0" data-account-avatar="">
      <span className="grid size-14 place-items-center rounded-full bg-gradient-to-br from-primary to-primary/80 text-lg font-semibold text-primary-foreground shadow-sm">
        {person.slice(0, 1) || <Check className="size-5" />}
      </span>
      <span className="absolute -right-0.5 -bottom-0.5 size-3.5 rounded-full border-2 border-card bg-status-success" />
    </span>
  )
}

export function AccountPreview({ scenario }: { scenario: ScenarioId }) {
  const [state, setState] = useState(() => initialState(scenario))
  const [operation, setOperation] = useState<Operation | null>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)
  const signInRef = useRef<HTMLButtonElement>(null)
  const accountListRef = useRef<HTMLDivElement>(null)
  const dialogReturnRef = useRef<HTMLButtonElement>(null)
  const step = state.step
  const missing = missingAccount(state)

  function focusPageAction() {
    requestAnimationFrame(() => (signInRef.current ?? accountListRef.current)?.focus())
  }

  useEffect(() => {
    if (!step) {
      return
    }
    const timer = window.setTimeout(
      () => {
        const next = advance(state)
        const focusWasOnCancel = document.activeElement === cancelRef.current
        setState(next)
        if (!state.startup && !next.step && !next.reason) {
          toast.success('登录已完成')
        }
        if (!next.step && focusWasOnCancel) {
          focusPageAction()
        }
      },
      step === 'w3' ? 1100 : 1900
    )
    return () => window.clearTimeout(timer)
  }, [state, step])

  function closeOperation() {
    if (operation?.kind === 'manual') {
      toast.info('已取消登录')
    }
    setOperation(null)
    requestAnimationFrame(() => dialogReturnRef.current?.focus())
  }

  function confirmOperation(account: Account, kind: Operation['kind']) {
    const logout = kind === 'logout'
    setState({
      ...state,
      [account]: logout ? null : 'same',
      reason: state.reason?.account === account ? undefined : state.reason
    })
    setOperation(null)
    toast.success(logout ? `已退出 ${accountNames[account]}` : `${accountNames[account]} 已登录`)
    focusPageAction()
  }

  function checkStatus(account: Account) {
    setState({ ...state, [account]: 'same' })
    toast.success(`${accountNames[account]} 登录状态已确认`)
    focusPageAction()
  }

  const activeName = operation ? accountNames[operation.account] : ''
  return (
    <SettingsSection
      id="internal-accounts"
      title="内网账户"
      description="登录 W3 访问内网，登录建木使用内置模型提供商。"
      isActive
      headerAction={
        !step && missing ? (
          <Button
            ref={signInRef}
            size="sm"
            onClick={() => {
              setState({ ...state, step: missing, reason: undefined })
              requestAnimationFrame(() => cancelRef.current?.focus())
            }}
          >
            <LogIn />
            一键登录
          </Button>
        ) : undefined
      }
    >
      <div ref={accountListRef} tabIndex={-1} className="space-y-3 outline-none">
        <SettingsGroup>
          {accounts.map((account) => {
            const name = accountNames[account]
            const label = account === 'w3' ? 'W3 账户' : '建木账户'
            const person = signedInPerson(state[account])
            const unknown = state[account] === 'unknown'
            return (
              <SettingsRow
                key={account}
                id={`${account}-account`}
                className={person ? 'py-3' : undefined}
                label={
                  person ? (
                    <span className="flex items-center gap-4">
                      <SignedInAvatar person={person} />
                      <span className="min-w-0 space-y-1">
                        <span className="flex flex-wrap items-center gap-1.5">
                          <span>{label}</span>
                          <Badge variant="success">
                            <Check />
                            已登录
                          </Badge>
                        </span>
                        <span className="block text-xs font-normal text-muted-foreground">
                          {person}
                        </span>
                      </span>
                    </span>
                  ) : (
                    label
                  )
                }
                labelAccessory={
                  !person && !unknown && step !== account ? (
                    <Badge variant="compactMuted">未登录</Badge>
                  ) : undefined
                }
                description={person ? undefined : descriptions[account]}
                control={
                  <div className="flex flex-wrap items-center gap-1">
                    {person ? (
                      <>
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={Boolean(step)}
                          aria-label={`打开首页（${name}）`}
                          onClick={() => toast.success(`已打开 ${name} 首页（演示）`)}
                        >
                          打开首页
                          <ArrowUpRight />
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost-muted"
                          disabled={Boolean(step)}
                          aria-label={`${label}：退出登录`}
                          onClick={(event) => {
                            dialogReturnRef.current = event.currentTarget
                            setOperation({ account, kind: 'logout' })
                          }}
                        >
                          <LogOut />
                          退出登录
                        </Button>
                      </>
                    ) : (
                      !unknown && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={Boolean(step)}
                          aria-label={`${label}：手动登录`}
                          onClick={(event) => {
                            dialogReturnRef.current = event.currentTarget
                            setOperation({ account, kind: 'manual' })
                          }}
                        >
                          手动登录
                        </Button>
                      )
                    )}
                  </div>
                }
              />
            )
          })}
        </SettingsGroup>
        <AccountNotices
          state={state}
          cancelRef={cancelRef}
          onCheck={checkStatus}
          onCancel={() => {
            setState({
              ...state,
              step: null,
              startup: false,
              failure: state.startup ? undefined : state.failure
            })
            if (!state.startup) {
              toast.info('已取消登录')
            }
            focusPageAction()
          }}
        />
      </div>
      {operation?.kind === 'logout' && (
        <AccountSignOutDialog
          open
          busy={false}
          title={`退出 ${activeName} 登录？`}
          description={`只退出当前档案的 ${activeName}，不影响 ${operation.account === 'w3' ? '建木' : 'W3'}。`}
          cancel="取消"
          confirm={{ label: '退出登录', run: () => confirmOperation(operation.account, 'logout') }}
          onOpenChange={(open) => {
            if (!open) {
              closeOperation()
            }
          }}
        />
      )}
      {operation?.kind === 'manual' && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) {
              closeOperation()
            }
          }}
        >
          <DialogContent initialFocus="cancel" className="sm:max-w-[420px]">
            <DialogHeader>
              <DialogTitle>{activeName} 官方登录页（演示）</DialogTitle>
              <DialogDescription>
                真实应用在官方窗口完成登录；此处只模拟该服务确认身份后的结果。
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <DialogCancel variant="ghost">取消</DialogCancel>
              <Button size="sm" onClick={() => confirmOperation(operation.account, 'manual')}>
                完成演示登录
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </SettingsSection>
  )
}
