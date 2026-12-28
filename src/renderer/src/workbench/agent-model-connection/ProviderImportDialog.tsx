import { useRef, useState } from 'react'
import { toast } from 'sonner'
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
import type {
  ProviderImportCommit,
  ProviderImportPreview,
  ProviderImportSource
} from '../../../../shared/workbench/provider-import'
import { modelConnectionCall, notifyModelConnectionChange } from './model-connection-data'
import {
  initialProviderImportDraft,
  ProviderImportCandidate,
  providerImportDraftPlan,
  type ProviderImportDraft
} from './ProviderImportCandidate'
import { useProviderImportCopy } from './provider-import-copy'

export function ProviderImportDialog({
  source,
  sourceName,
  preview,
  onSaved,
  onClose,
  onCloseAutoFocus
}: {
  source: ProviderImportSource
  sourceName: string
  preview: ProviderImportPreview
  onSaved(): void
  onClose(): void
  onCloseAutoFocus(event: Event): void
}) {
  const copy = useProviderImportCopy()
  const [review, setReview] = useState(preview)
  const [drafts, setDrafts] = useState<Record<string, ProviderImportDraft>>({})
  const [staleIds, setStaleIds] = useState<Set<string>>()
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  const heading = useRef<HTMLHeadingElement>(null)

  const reserved = new Map<string, string>()
  const choices = review.rows.flatMap((row): ProviderImportCommit['rows'] => {
    const draft = drafts[row.id]
    if (!draft?.selected || !providerImportDraftPlan(row, draft).ready) {
      return []
    }
    const { mode, name, providerId, copyKey } = draft
    if (mode === 'new') {
      return [{ id: row.id, mode, name, copyKey }]
    }
    if (!providerId || reserved.has(providerId)) {
      return []
    }
    reserved.set(providerId, row.id)
    return [{ id: row.id, mode, providerId, copyKey }]
  })

  function markStale(ids: string[]) {
    setStaleIds(new Set(ids))
    toast.warning(copy.pending(ids.length))
  }

  async function save() {
    if (!choices.length || pending.current || staleIds) {
      return
    }
    pending.current = true
    setBusy(true)
    setFailed(false)
    const response = await modelConnectionCall((api) =>
      api.commitProviderImport({ token: review.token, rows: choices })
    )
    pending.current = false
    setBusy(false)
    if (!response.ok) {
      if (response.code === 'stale-preview') {
        markStale(choices.map(({ id }) => id))
      } else {
        setFailed(true)
        toast.error(copy.failed)
      }
      return
    }
    const imported = response.value.filter(({ status }) => status !== 'stale').length
    const stale = response.value.filter(({ status }) => status === 'stale')
    if (!imported) {
      markStale(stale.map(({ id }) => id))
      return
    }
    notifyModelConnectionChange()
    onSaved()
    onClose()
    if (stale.length) {
      toast.warning(copy.partial(imported, stale.length))
    } else {
      toast.success(copy.saved(imported))
    }
  }

  async function retryPreview() {
    if (pending.current || !staleIds) {
      return
    }
    pending.current = true
    setBusy(true)
    const response = await modelConnectionCall((api) => api.previewProviderImport(source))
    pending.current = false
    setBusy(false)
    if (!response.ok) {
      toast.error(copy.unreadable)
      return
    }
    const rows = response.value.rows.filter(({ id }) => staleIds.has(id))
    if (!rows.length) {
      toast.warning(copy.empty)
      return
    }
    setDrafts({})
    setReview({ ...response.value, rows })
    setStaleIds(undefined)
    heading.current?.focus()
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) {
          onClose()
        }
      }}
    >
      <DialogContent
        lang={copy.lang}
        size="list"
        busy={busy}
        className="flex max-h-[min(85dvh,760px)] flex-col"
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          heading.current?.focus()
        }}
        onCloseAutoFocus={onCloseAutoFocus}
        onPointerDownOutside={(event) => event.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle ref={heading} tabIndex={-1}>
            {copy.from(sourceName)}
          </DialogTitle>
          <DialogDescription className="break-all">
            <span className="font-mono">{review.path}</span>
          </DialogDescription>
        </DialogHeader>
        <ul className="min-h-0 overflow-y-auto scrollbar-sleek">
          {review.rows.map((row) => (
            <ProviderImportCandidate
              key={row.id}
              row={row}
              draft={drafts[row.id] ?? initialProviderImportDraft(row)}
              disabled={busy || !!staleIds}
              reserved={(provider) => reserved.has(provider) && reserved.get(provider) !== row.id}
              onChange={(draft) =>
                setDrafts((current) => ({
                  ...current,
                  [row.id]: {
                    ...draft,
                    selected: draft.selected && !!providerImportDraftPlan(row, draft).ready
                  }
                }))
              }
            />
          ))}
        </ul>
        <DialogFooter>
          <DialogCancel onClick={onClose} disabled={busy}>
            {copy.cancel}
          </DialogCancel>
          {staleIds ? (
            <Button disabled={busy} onClick={() => void retryPreview()}>
              {busy ? copy.reading : copy.retryPreview}
            </Button>
          ) : (
            <Button disabled={busy || !choices.length} onClick={() => void save()}>
              {busy ? copy.saving : failed ? copy.retry : copy.confirm(choices.length)}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
