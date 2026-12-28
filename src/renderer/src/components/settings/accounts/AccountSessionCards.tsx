import { Check, Loader2 } from 'lucide-react'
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

export function AccountAvatar({ initial }: { initial?: string }): React.JSX.Element {
  return (
    <span aria-hidden="true" className="relative shrink-0">
      <span className="grid size-14 place-items-center rounded-full bg-gradient-to-br from-primary to-primary/80 text-lg font-semibold text-primary-foreground shadow-sm">
        {initial || <Check className="size-5" />}
      </span>
      <span className="absolute -right-0.5 -bottom-0.5 size-3.5 rounded-full border-2 border-card bg-status-success" />
    </span>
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
  confirm: { label: string; run: () => void }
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
