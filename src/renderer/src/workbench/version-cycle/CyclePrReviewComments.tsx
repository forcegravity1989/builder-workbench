import React, { useState } from 'react'
import { Check, Loader2, MessageSquare, Send, XCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { ReviewVerdictEvent } from '../../../../shared/workbench/cycle-pr-review'
import type { CyclePrCommentItem } from './use-cycle-pr-review'

function formatCommentTime(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) {
    return ''
  }
  return new Intl.DateTimeFormat('zh-CN', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  }).format(date)
}

export function CyclePrReviewComments({
  comments,
  canSubmitVerdict,
  isOpenPr,
  busyAction,
  onAddComment,
  onSubmitVerdict
}: {
  comments: CyclePrCommentItem[]
  canSubmitVerdict: boolean
  isOpenPr: boolean
  busyAction: 'comment' | 'approve' | 'request_changes' | 'merge' | null
  onAddComment: (body: string) => Promise<boolean>
  onSubmitVerdict: (event: ReviewVerdictEvent, body: string) => Promise<boolean>
}): React.JSX.Element {
  const [draft, setDraft] = useState('')
  const busy = busyAction !== null

  const runComment = async (): Promise<void> => {
    if (await onAddComment(draft)) {
      setDraft('')
    }
  }

  const runVerdict = async (event: ReviewVerdictEvent): Promise<void> => {
    if (await onSubmitVerdict(event, draft)) {
      setDraft('')
    }
  }

  return (
    <aside className="cpr-comments-pane" aria-label="评审评论">
      <div className="cpr-comments-head">
        <MessageSquare size={14} aria-hidden="true" />
        <span>评审记录</span>
        <span className="cpr-comments-count">{comments.length}</span>
      </div>

      <div className="cpr-composer">
        <textarea
          className="cpr-composer-input"
          rows={3}
          placeholder="填写评审意见…"
          value={draft}
          disabled={busy}
          onChange={(event) => setDraft(event.target.value)}
        />
        <div className="cpr-composer-actions">
          <Button
            type="button"
            variant="outline"
            size="toolbar"
            disabled={busy || !draft.trim()}
            onClick={() => void runComment()}
          >
            {busyAction === 'comment' ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <Send className="size-3.5" />
            )}
            评论
          </Button>
          {canSubmitVerdict && isOpenPr ? (
            <>
              <Button
                type="button"
                variant="outline"
                size="toolbar"
                disabled={busy || !draft.trim()}
                onClick={() => void runVerdict('REQUEST_CHANGES')}
              >
                {busyAction === 'request_changes' ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <XCircle className="size-3.5" />
                )}
                请求修改
              </Button>
              <Button
                type="button"
                variant="default"
                size="toolbar"
                disabled={busy}
                onClick={() => void runVerdict('APPROVE')}
              >
                {busyAction === 'approve' ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <Check className="size-3.5" />
                )}
                批准
              </Button>
            </>
          ) : null}
        </div>
      </div>

      <div className="cpr-comments-list">
        {comments.length === 0 ? (
          <div className="cpr-comments-empty">暂无评审意见</div>
        ) : (
          comments.map((comment) => (
            <article key={comment.id} className="cpr-comment-item">
              <header className="cpr-comment-meta">
                <span className="cpr-comment-author">{comment.author}</span>
                <span className="cpr-comment-time">{formatCommentTime(comment.createdAt)}</span>
              </header>
              <div className="cpr-comment-body">{comment.body}</div>
            </article>
          ))
        )}
      </div>
    </aside>
  )
}
