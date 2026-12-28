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
import { diffFromText } from '../../../../../src/shared/native-chat/tools/native-chat-diff'
import { names, reviewDiff, type Files, type ReviewAgent, type Saved } from './review-fixtures'

export type Preview = {
  mode: 'inspect' | 'connect' | 'disconnect'
  opener: HTMLButtonElement
  before: Files
  after: Files
  plan?: Saved
}

export function ReviewDiffDialog({
  agent,
  preview,
  saving,
  onClose,
  onCommit
}: {
  agent: ReviewAgent
  preview: Preview
  saving: boolean
  onClose(): void
  onCommit(): void
}) {
  const { mode } = preview
  const files = reviewDiff(preview.before, preview.after)
  const title =
    mode === 'inspect'
      ? `${names[agent]} 配置差异`
      : `${mode === 'disconnect' ? '解除' : '接入'} ${names[agent]}`
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !saving) {
          onClose()
        }
      }}
    >
      <DialogContent
        lang="zh"
        size="review"
        className="h-auto max-h-[min(28rem,calc(100dvh-3rem))]"
        initialFocus="cancel"
        busy={saving}
        aria-describedby={undefined}
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          if (preview.opener.isConnected) {
            preview.opener.focus()
          }
        }}
      >
        <DialogHeader className="sr-only">
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto scrollbar-sleek">
          {files.length === 0 && <p className="text-sm text-muted-foreground">没有配置变更</p>}
          {files.map(({ path, text }) => (
            <section key={path} className="amc-stack">
              <h4 className="amc-literal">{path}</h4>
              <div
                role="region"
                tabIndex={0}
                aria-label={`${path} 配置差异`}
                className="amc-native-diff amc-preview-diff scrollbar-sleek"
              >
                <NativeChatDiffView
                  lines={(
                    diffFromText(text.replace(/^Index:[^\n]*\r?\n=+\r?\n/u, ''), 2000) ?? []
                  ).filter(({ kind, text }) => kind !== 'meta' || !/^(?:--- |\+\+\+ )/u.test(text))}
                />
              </div>
            </section>
          ))}
        </div>
        <DialogFooter className="mt-0 shrink-0">
          <DialogCancel>{mode === 'inspect' ? '关闭' : '取消'}</DialogCancel>
          {mode !== 'inspect' && (
            <Button
              type="button"
              size="sm"
              variant={mode === 'disconnect' ? 'destructive' : 'default'}
              disabled={saving}
              onClick={onCommit}
            >
              {mode === 'disconnect' ? '解除接入' : '确认接入'}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
