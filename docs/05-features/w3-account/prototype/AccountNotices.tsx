import type { ReactNode, RefObject } from 'react'
import { CircleAlert, CircleHelp, Loader2, RefreshCw, TriangleAlert } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
import {
  accountNames,
  accounts,
  signedInPerson,
  type Account,
  type DemoState
} from './account-demo'

type Tone = 'progress' | 'unconfirmed' | 'warning' | 'error'
const tones = {
  progress: {
    icon: Loader2,
    className: 'animate-spin text-muted-foreground motion-reduce:animate-none'
  },
  unconfirmed: { icon: CircleHelp, className: 'text-muted-foreground' },
  warning: { icon: TriangleAlert, className: 'text-status-warning-text' },
  error: { icon: CircleAlert, className: 'text-destructive' }
} satisfies Record<Tone, { icon: typeof CircleAlert; className: string }>

function Notice({
  tone,
  children,
  action
}: {
  tone: Tone
  children: ReactNode
  action?: ReactNode
}) {
  const { icon: Icon, className } = tones[tone]
  return (
    <div className="flex min-h-10 flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-border bg-muted/40 px-3 py-2">
      <p
        role={tone === 'error' ? 'alert' : 'status'}
        className="flex min-w-0 flex-1 basis-36 items-start gap-2 text-sm text-foreground"
      >
        <Icon aria-hidden="true" className={cn('mt-0.5 size-4 shrink-0', className)} />
        <span>{children}</span>
      </p>
      {action}
    </div>
  )
}

export function AccountNotices({
  state,
  cancelRef,
  onCancel,
  onCheck
}: {
  state: DemoState
  cancelRef: RefObject<HTMLButtonElement | null>
  onCancel(): void
  onCheck(account: Account): void
}) {
  const step = state.step
  const unconfirmed = accounts.filter((account) => state[account] === 'unknown')
  const mismatch =
    signedInPerson(state.w3) && signedInPerson(state.jianmu) && state.w3 !== state.jianmu
  if (!step && !state.reason && !mismatch && unconfirmed.length === 0) {
    return null
  }
  return (
    <section aria-label="账户提示" className="space-y-2">
      {step && (
        <Notice
          tone="progress"
          action={
            <Button ref={cancelRef} size="sm" variant="ghost" onClick={onCancel}>
              取消
            </Button>
          }
        >
          {state.startup
            ? '正在从系统浏览器复用建木登录…'
            : step === 'w3'
              ? '正在确认 W3 登录…'
              : '正在确认建木登录…'}
        </Notice>
      )}
      {state.reason && <Notice tone="error">{state.reason.message}</Notice>}
      {unconfirmed.map((account) => (
        <Notice
          key={account}
          tone="unconfirmed"
          action={
            <Button
              size="sm"
              variant="outline"
              aria-label={`${accountNames[account]} 登录：重试确认`}
              onClick={() => onCheck(account)}
            >
              <RefreshCw />
              重试确认
            </Button>
          }
        >
          {accountNames[account]} 登录暂未确认。
        </Notice>
      ))}
      {mismatch && <Notice tone="warning">W3 和建木当前登录的不是同一人。</Notice>}
    </section>
  )
}
