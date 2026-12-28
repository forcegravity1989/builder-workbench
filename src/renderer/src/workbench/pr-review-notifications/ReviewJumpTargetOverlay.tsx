import React from 'react'
import { AlertCircle, CheckCircle2, RotateCw, X } from 'lucide-react'
import { resolveReviewJumpBanner } from '../../../../shared/pr-review-jump-motion'
import { clearReviewJump, retryLastReviewJump, useReviewJumpState } from './jump-store'
import './pr-review-jump-motion.css'

/**
 * Non-blocking top progress bar, external-attribution pill, and arrival edge highlight
 * mounted inside the main workspace container during PR / MR / prototype review jumps.
 */
export function ReviewJumpTargetOverlay(): React.JSX.Element | null {
  const jump = useReviewJumpState()
  const banner = resolveReviewJumpBanner(jump)
  if (!banner) {
    return null
  }

  const inProgress = banner.phase === 'launching' || banner.phase === 'navigating'
  const arrived = banner.phase === 'arrived'
  const failed = banner.phase === 'failed'

  return (
    <>
      {inProgress ? (
        <div
          className="wb-review-progress-track"
          data-tone={banner.tone}
          data-review-jump-progress={banner.phase}
          aria-hidden="true"
        >
          <div className="wb-review-progress-bar" />
        </div>
      ) : null}

      {arrived ? (
        <div
          key={`arrival-${jump.jumpId}`}
          className="wb-review-arrival-ring"
          data-review-jump-arrival=""
          aria-hidden="true"
        />
      ) : null}

      <div
        role="status"
        aria-live="polite"
        data-review-jump-banner={banner.phase}
        data-tone={banner.tone}
        className="wb-review-stage-banner"
      >
        {inProgress ? (
          <span className="wb-review-pulse-dot" data-tone={banner.tone} aria-hidden="true" />
        ) : arrived ? (
          <CheckCircle2 className="size-3.5 shrink-0 text-status-success" />
        ) : (
          <AlertCircle className="size-3.5 shrink-0 text-destructive" />
        )}

        <div className="min-w-0">
          <div className="truncate font-medium">{banner.message}</div>
          {banner.detail ? (
            <div className="truncate text-[11px] opacity-80">{banner.detail}</div>
          ) : null}
        </div>

        {failed ? (
          <button
            type="button"
            onClick={() => retryLastReviewJump()}
            className="inline-flex shrink-0 items-center gap-1 rounded-full border border-current/25 px-2 py-0.5 text-[11px] font-medium transition-colors hover:bg-foreground/5"
          >
            <RotateCw className="size-3" />
            重试
          </button>
        ) : null}

        <button
          type="button"
          aria-label="关闭跳转提示"
          onClick={() => clearReviewJump(jump.jumpId)}
          className="inline-flex size-5 shrink-0 items-center justify-center rounded-full opacity-65 transition-opacity hover:opacity-100"
        >
          <X className="size-3" />
        </button>
      </div>
    </>
  )
}
