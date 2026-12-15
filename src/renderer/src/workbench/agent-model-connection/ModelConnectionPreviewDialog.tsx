import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { LoaderCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { DialogCancel } from '@/components/ui/dialog-parts'
import { NativeChatDiffView } from '@/components/native-chat/tools/diffs/NativeChatDiffView'
import { diffFromText } from '../../../../shared/native-chat/tools/native-chat-diff'
import type {
  ModelConnectionPreview,
  ModelConnectionPreviewInput
} from '../../../../shared/workbench/agent-model-connection'
import { modelConnectionCall } from './model-connection-data'
import { AGENT_NAME, CONNECTION_ERROR, type OperationFailure } from './model-connection-ui'

export type PreviewTarget = {
  input: ModelConnectionPreviewInput
  update: boolean
  opener: HTMLButtonElement
}

export function ModelConnectionPreviewDialog({
  target,
  allowApply,
  onClose,
  onCommitted,
  onNativeFailure,
  onPreviewRead
}: {
  target: PreviewTarget
  allowApply: boolean
  onClose(): void
  onCommitted(preview: ModelConnectionPreview): Promise<boolean>
  onNativeFailure(failure: OperationFailure): void
  onPreviewRead(): void
}): React.JSX.Element {
  const [preview, setPreview] = useState<ModelConnectionPreview | null>(null)
  const [working, setWorking] = useState<'reading' | 'writing' | null>('reading')
  const [failed, setFailed] = useState(false)
  const latest = useRef({ generation: 0 })
  const writing = useRef(false)
  const disconnect = target.input.action === 'disconnect'
  const canCommit = !!preview && !working && !failed && allowApply
  const read = useCallback(async () => {
    const request = ++latest.current.generation
    setWorking('reading')
    setFailed(false)
    setPreview(null)
    const result = await modelConnectionCall((api) => api.preview(target.input))
    if (request !== latest.current.generation) {
      return
    }
    if (result.ok) {
      setPreview(result.value)
      onPreviewRead()
    } else {
      setFailed(true)
      onNativeFailure(result)
      toast.error(CONNECTION_ERROR[result.code])
    }
    setWorking(null)
  }, [onNativeFailure, onPreviewRead, target.input])

  useEffect(() => {
    const requestState = latest.current
    void read()
    return () => {
      requestState.generation++
    }
  }, [read])

  async function commit(): Promise<void> {
    if (!preview || !canCommit || writing.current) {
      return
    }
    writing.current = true
    setWorking('writing')
    const result = await modelConnectionCall((api) => api.commit({ token: preview.token }))
    if (result.ok && (await onCommitted(preview))) {
      writing.current = false
      onClose()
      return
    }
    if (!result.ok) {
      onNativeFailure(result)
      toast.error(CONNECTION_ERROR[result.code])
    } else {
      toast.error('无法从原生配置确认操作结果，重新读取后再决定。')
    }
    writing.current = false
    setWorking(null)
    setPreview(null)
    setFailed(true)
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !writing.current) {
          onClose()
        }
      }}
    >
      <DialogContent
        lang="zh"
        size="review"
        className="h-auto max-h-[min(28rem,calc(100dvh-3rem))]"
        initialFocus="cancel"
        busy={working === 'writing'}
        aria-describedby={undefined}
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          if (target.opener.isConnected && !target.opener.disabled) {
            target.opener.focus()
          } else {
            target.opener
              .closest('[data-settings-row]')
              ?.querySelector<HTMLButtonElement>('button[aria-expanded]')
              ?.focus()
          }
        }}
      >
        <DialogHeader className="sr-only">
          <DialogTitle>
            {disconnect ? '解除' : target.update ? '更新' : '接入'} {AGENT_NAME[target.input.agent]}
          </DialogTitle>
        </DialogHeader>
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto scrollbar-sleek">
          {working === 'reading' && (
            <LoaderCircle className="size-4 animate-spin" aria-label="正在读取配置差异" />
          )}
          {preview?.diffs
            ?.filter((diff) => !diff.private)
            .map((diff) => (
              <section key={diff.path} className="amc-stack">
                <h4 className="amc-literal">{diff.path}</h4>
                <div
                  className="amc-native-diff amc-preview-diff scrollbar-sleek"
                  tabIndex={0}
                  role="region"
                  aria-label="原生配置差异"
                >
                  <NativeChatDiffView
                    lines={(
                      diffFromText(diff.text.replace(/^Index:[^\n]*\r?\n=+\r?\n/u, ''), 2000) ?? []
                    ).filter(
                      ({ kind, text }) => kind !== 'meta' || !/^(?:--- |\+\+\+ )/u.test(text)
                    )}
                  />
                </div>
              </section>
            ))}
        </div>
        <DialogFooter
          className="mt-0 shrink-0"
          start={
            failed && !working ? (
              <Button type="button" size="sm" variant="outline" onClick={() => void read()}>
                重新读取配置
              </Button>
            ) : undefined
          }
        >
          <DialogCancel>取消</DialogCancel>
          <Button
            type="button"
            size="sm"
            variant={disconnect ? 'destructive' : 'default'}
            disabled={!canCommit}
            onClick={() => void commit()}
          >
            {disconnect ? '解除接入' : '确认接入'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
