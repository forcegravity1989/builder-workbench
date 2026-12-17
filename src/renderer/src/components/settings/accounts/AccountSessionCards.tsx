import { AlertCircle, Loader2, LogIn, RefreshCw, ShieldCheck } from 'lucide-react'
import type { ReactNode } from 'react'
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
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'

type Action = { label: string; run?: () => void }

export function AccountCardShell({ children }: { children: ReactNode }): React.JSX.Element {
  return <div className="rounded-xl border border-border bg-card p-6 shadow-xs">{children}</div>
}

function AccountStatusCard({
  icon,
  title,
  children
}: {
  icon: ReactNode
  title: string
  children: ReactNode
}): React.JSX.Element {
  return (
    <div className="mx-auto w-full max-w-[520px]">
      <AccountCardShell>
        <div className="flex flex-col items-center text-center">
          {icon}
          <h3 className="mt-4 text-lg font-semibold">{title}</h3>
          {children}
        </div>
      </AccountCardShell>
    </div>
  )
}

export function AccountWelcomeCard({
  title,
  body,
  reuse,
  reuseTooltip,
  manual,
  note
}: {
  title: string
  body: string
  reuse: Action
  reuseTooltip?: string
  manual: Action
  note?: string
}): React.JSX.Element {
  const reuseButton = (
    <Button
      type="button"
      size="lg"
      className="mt-6 w-full max-w-[240px] aria-disabled:cursor-default"
      disabled={!reuse.run && !reuseTooltip}
      aria-disabled={!reuse.run || undefined}
      onClick={reuse.run}
    >
      <RefreshCw className="size-4" />
      {reuse.label}
    </Button>
  )
  return (
    <AccountStatusCard
      title={title}
      icon={
        <div className="grid size-14 place-items-center rounded-2xl bg-primary/10 text-primary">
          <ShieldCheck className="size-7" />
        </div>
      }
    >
      <p className="mt-2 max-w-[380px] text-sm leading-6 text-muted-foreground">{body}</p>
      {reuseTooltip ? (
        <Tooltip>
          <TooltipTrigger asChild>{reuseButton}</TooltipTrigger>
          <TooltipContent className="max-w-[260px] text-wrap">{reuseTooltip}</TooltipContent>
        </Tooltip>
      ) : (
        reuseButton
      )}
      <div className="mt-2">
        <Button type="button" variant="ghost" size="sm" onClick={manual.run} disabled={!manual.run}>
          <LogIn className="size-4" />
          {manual.label}
        </Button>
      </div>
      {note && <p className="mt-4 text-xs text-muted-foreground">{note}</p>}
    </AccountStatusCard>
  )
}

export function AccountWaitingCard({
  title,
  body,
  waiting,
  cancel,
  note
}: {
  title: string
  body: string
  waiting: string
  cancel: Action
  note: string
}): React.JSX.Element {
  return (
    <AccountStatusCard
      title={title}
      icon={
        <div className="grid size-14 place-items-center rounded-2xl bg-muted text-muted-foreground">
          <Loader2 className="size-7 animate-spin" />
        </div>
      }
    >
      <p className="mt-2 max-w-[380px] text-sm leading-6 text-muted-foreground" role="status">
        {body}
      </p>
      <Button type="button" size="lg" className="mt-6 w-full max-w-[240px]" disabled>
        <Loader2 className="size-4 animate-spin" />
        {waiting}
      </Button>
      <div className="mt-2">
        <Button type="button" variant="ghost" size="sm" onClick={cancel.run} disabled={!cancel.run}>
          {cancel.label}
        </Button>
      </div>
      <p className="mt-3 text-xs text-muted-foreground">{note}</p>
    </AccountStatusCard>
  )
}

export function AccountFailureCard({
  title,
  reason,
  retry,
  fallback
}: {
  title: string
  reason: string
  retry: Action
  fallback?: Action
}): React.JSX.Element {
  return (
    <AccountStatusCard
      title={title}
      icon={
        <div className="grid size-14 place-items-center rounded-2xl bg-destructive/10 text-destructive">
          <AlertCircle className="size-7" />
        </div>
      }
    >
      <div
        role="alert"
        className="mt-3 w-full rounded-lg border border-border bg-muted/40 p-3 text-left text-xs leading-5 text-muted-foreground"
      >
        {reason}
      </div>
      <Button type="button" size="lg" className="mt-5 w-full max-w-[240px]" onClick={retry.run}>
        <RefreshCw className="size-4" />
        {retry.label}
      </Button>
      {fallback && (
        <div className="mt-2">
          <Button type="button" variant="ghost" size="sm" onClick={fallback.run}>
            <LogIn className="size-4" />
            {fallback.label}
          </Button>
        </div>
      )}
    </AccountStatusCard>
  )
}

export function AccountSignOutDialog({
  open,
  busy,
  title,
  description,
  cancel,
  confirm,
  onOpenChange
}: {
  open: boolean
  busy: boolean
  title: string
  description: string
  cancel: string
  confirm: Action
  onOpenChange(open: boolean): void
}): React.JSX.Element {
  return (
    <Dialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <DialogContent className="sm:max-w-[420px]" busy={busy} initialFocus="cancel">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <DialogCancel variant="ghost">{cancel}</DialogCancel>
          <Button type="button" size="sm" onClick={confirm.run} disabled={busy}>
            {busy && <Loader2 className="size-4 animate-spin" />}
            {confirm.label}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
