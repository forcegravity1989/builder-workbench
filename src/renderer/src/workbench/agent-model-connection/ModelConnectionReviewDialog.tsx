import { useCallback, useEffect, useRef, useState } from 'react'
import { LoaderCircle } from 'lucide-react'
import { toast } from 'sonner'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { DialogCancel } from '@/components/ui/dialog-parts'
import type {
  ModelConnectionDiff,
  ModelConnectionReviewInput
} from '../../../../shared/workbench/agent-model-connection'
import { ModelConnectionDiffView } from './ModelConnectionDiffView'
import { modelConnectionCall } from './model-connection-data'
import { AGENT_NAME, CONNECTION_ERROR } from './model-connection-ui'

export type ReviewTarget = { input: ModelConnectionReviewInput; opener: HTMLButtonElement }
type ScrollPositions = Map<string, { top: number; left: number }>
type Snapshot = { revision: string; diffs: ModelConnectionDiff[]; scroll: ScrollPositions }
const remembered = new Map<string, Snapshot>()

function scrollRegions(root: HTMLDivElement): HTMLDivElement[] {
  return [root, ...root.querySelectorAll<HTMLDivElement>('[data-connection-diff-path]')]
}

function remember(key: string, snapshot: Snapshot): void {
  if (!remembered.has(key) && remembered.size >= 24) {
    const oldest = remembered.keys().next().value
    if (oldest) {
      remembered.delete(oldest)
    }
  }
  remembered.set(key, snapshot)
}

export function ModelConnectionReviewDialog({
  target,
  onClose
}: {
  target: ReviewTarget
  onClose(): void
}): React.JSX.Element {
  const key = JSON.stringify([target.input.agent, target.input.selection])
  const [snapshot, setSnapshot] = useState(() => remembered.get(key))
  const [loading, setLoading] = useState(!snapshot)
  const scrollRoot = useRef<HTMLDivElement | null>(null)
  const restoreScroll = useCallback(
    (node: HTMLDivElement | null) => {
      scrollRoot.current = node
      if (node && snapshot) {
        for (const region of scrollRegions(node)) {
          const position = snapshot.scroll.get(region.dataset.connectionDiffPath ?? '')
          if (position) {
            region.scrollTop = position.top
            region.scrollLeft = position.left
          }
        }
      }
    },
    [snapshot]
  )
  useEffect(() => {
    let current = true
    const cached = remembered.get(key)
    void modelConnectionCall((api) =>
      api.review({ ...target.input, revision: cached?.revision })
    ).then((result) => {
      if (!current) {
        return
      }
      setLoading(false)
      if (result.ok && result.value.diffs) {
        const next = {
          revision: result.value.revision,
          diffs: result.value.diffs,
          scroll: cached?.scroll ?? new Map()
        }
        remember(key, next)
        setSnapshot(next)
      } else if (!result.ok) {
        remembered.delete(key)
        setSnapshot(undefined)
        toast.error(CONNECTION_ERROR[result.code])
      }
    })
    return () => {
      current = false
    }
  }, [key, target])
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) {
          if (snapshot && scrollRoot.current) {
            for (const region of scrollRegions(scrollRoot.current)) {
              snapshot.scroll.set(region.dataset.connectionDiffPath ?? '', {
                top: region.scrollTop,
                left: region.scrollLeft
              })
            }
          }
          onClose()
        }
      }}
    >
      <DialogContent
        lang="zh"
        size="review"
        className="h-auto max-h-[min(28rem,calc(100dvh-3rem))]"
        initialFocus="cancel"
        aria-describedby={undefined}
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          target.opener.focus()
        }}
      >
        <DialogHeader className="sr-only">
          <DialogTitle>{AGENT_NAME[target.input.agent]} 配置差异</DialogTitle>
        </DialogHeader>
        <div
          className="min-h-0 flex-1 space-y-3 overflow-y-auto scrollbar-sleek"
          ref={restoreScroll}
        >
          {loading && (
            <LoaderCircle className="size-4 animate-spin" aria-label="正在读取配置差异" />
          )}
          {snapshot && <ModelConnectionDiffView diffs={snapshot.diffs} />}
        </div>
        <DialogFooter className="mt-0 shrink-0">
          <DialogCancel>关闭</DialogCancel>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
