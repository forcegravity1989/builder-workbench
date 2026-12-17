import { useState } from 'react'
import {
  AlertCircle,
  ArrowUpRight,
  Check,
  CheckCircle2,
  Globe,
  Loader2,
  LogOut
} from 'lucide-react'
import { Button } from '@/components/ui/button'

export function AccountSignedInCards({
  name,
  detail,
  avatarInitial,
  badge,
  signOut,
  web
}: {
  name: string
  detail?: string
  avatarInitial?: string
  badge: string
  signOut: { label: string; run: () => void }
  web: {
    label: string
    description: string
    opened: string
    failed: string
    open: () => Promise<string | undefined>
  }
}): React.JSX.Element {
  const [feedback, setFeedback] = useState<{ error?: string } | null>(null)
  const [opening, setOpening] = useState(false)

  async function openShortcut(): Promise<void> {
    setOpening(true)
    setFeedback(null)
    try {
      setFeedback({ error: await web.open() })
    } catch {
      setFeedback({ error: web.failed })
    } finally {
      setOpening(false)
    }
  }

  return (
    <div className="mx-auto w-full max-w-[520px] space-y-3">
      <div className="rounded-xl border border-border bg-card p-4 shadow-xs">
        <div className="flex flex-wrap items-center gap-4">
          <div aria-hidden="true" className="relative shrink-0">
            <div className="grid size-14 place-items-center rounded-full bg-gradient-to-br from-primary to-primary/80 text-lg font-semibold text-primary-foreground shadow-sm">
              {avatarInitial || <Check className="size-5" />}
            </div>
            <span className="absolute -right-0.5 -bottom-0.5 size-3.5 rounded-full border-2 border-card bg-status-success" />
          </div>
          <div className="min-w-20 flex-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <p className="truncate text-[15px] font-semibold">{name}</p>
              <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-status-success-border bg-status-success-background px-2 py-0.5 text-[11px] font-medium text-status-success">
                <Check className="size-3" />
                {badge}
              </span>
            </div>
            {detail && <p className="mt-1 truncate text-xs text-muted-foreground">{detail}</p>}
          </div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="ml-auto shrink-0"
            onClick={signOut.run}
          >
            <LogOut className="size-4" />
            {signOut.label}
          </Button>
        </div>
      </div>

      <button
        type="button"
        onClick={() => void openShortcut()}
        disabled={opening}
        className="group flex w-full items-center gap-3.5 rounded-xl border border-border bg-card p-4 text-left shadow-xs transition-colors hover:border-primary/30 hover:bg-accent/60 disabled:opacity-70"
      >
        <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
          {opening ? <Loader2 className="size-5 animate-spin" /> : <Globe className="size-5" />}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium">{web.label}</span>
          <span className="mt-0.5 block truncate text-xs text-muted-foreground">
            {web.description}
          </span>
        </span>
        <ArrowUpRight className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-foreground" />
      </button>

      {feedback?.error ? (
        <div
          className="flex items-center gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive"
          role="alert"
        >
          <AlertCircle className="size-4 shrink-0" />
          {feedback.error}
        </div>
      ) : feedback ? (
        <div
          className="flex items-center gap-2 rounded-lg border border-status-success-border bg-status-success-background px-3 py-2 text-xs text-status-success"
          role="status"
        >
          <CheckCircle2 className="size-4 shrink-0" />
          {web.opened}
        </div>
      ) : null}
    </div>
  )
}
