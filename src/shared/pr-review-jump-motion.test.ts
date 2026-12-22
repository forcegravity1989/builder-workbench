import { describe, expect, it } from 'vitest'
import {
  IDLE_REVIEW_JUMP_STATE,
  REVIEW_JUMP_SLOW_THRESHOLD_MS,
  REVIEW_JUMP_VERY_SLOW_THRESHOLD_MS,
  advanceReviewJumpElapsed,
  beginReviewJump,
  canStartReviewJump,
  classifyReviewJumpWaitPhase,
  clearReviewJumpState,
  matchesReviewJumpTarget,
  resolveReviewItemInlineStatus,
  resolveReviewJumpBanner,
  transitionReviewJumpToArrived,
  transitionReviewJumpToFailed,
  transitionReviewJumpToNavigating,
  type ReviewJumpTarget
} from './pr-review-jump-motion'

const githubTarget: ReviewJumpTarget = {
  itemKey: 'github.com/forcegravity1989/builder-workbench#1188',
  kind: 'github',
  label: 'PR #1188',
  prNumber: 1188
}

const codehubTarget: ReviewJumpTarget = {
  itemKey: 'codehub.huawei.com/aipdu/benchmark#45',
  kind: 'codehub',
  label: 'MR #45',
  prNumber: 45
}

describe('pr-review-jump-motion state machine', () => {
  it('guards duplicate clicks on the same launching item while allowing switching to another item', () => {
    const launching = beginReviewJump(IDLE_REVIEW_JUMP_STATE, githubTarget, 1_000)
    expect(launching.phase).toBe('launching')
    expect(launching.jumpId).toBe(1)
    expect(canStartReviewJump(launching, githubTarget.itemKey)).toBe(false)
    expect(beginReviewJump(launching, githubTarget, 1_200)).toBe(launching)

    expect(canStartReviewJump(launching, codehubTarget.itemKey)).toBe(true)
    const switched = beginReviewJump(launching, codehubTarget, 1_300)
    expect(switched.jumpId).toBe(2)
    expect(switched.target).toEqual(codehubTarget)
  })

  it('transitions launching -> navigating -> arrived and ignores stale jumpId transitions', () => {
    const first = beginReviewJump(IDLE_REVIEW_JUMP_STATE, githubTarget, 1_000)
    const second = beginReviewJump(first, codehubTarget, 1_200)

    // Stale transition from first jump must be ignored.
    expect(transitionReviewJumpToNavigating(second, first.jumpId, 1_400)).toBe(second)
    expect(transitionReviewJumpToFailed(second, first.jumpId, 'stale error')).toBe(second)

    const navigating = transitionReviewJumpToNavigating(second, second.jumpId, 1_600)
    expect(navigating.phase).toBe('navigating')
    expect(navigating.elapsedMs).toBe(400)
    expect(matchesReviewJumpTarget(navigating, 'codehub', { prNumber: 45 })).toBe(true)
    expect(matchesReviewJumpTarget(navigating, 'codehub', { prNumber: 99 })).toBe(false)
    expect(matchesReviewJumpTarget(navigating, 'github', { prNumber: 45 })).toBe(false)

    const arrived = transitionReviewJumpToArrived(navigating, second.jumpId)
    expect(arrived.phase).toBe('arrived')
    expect(resolveReviewJumpBanner(arrived)?.tone).toBe('success')
    expect(resolveReviewJumpBanner(arrived)?.message).toContain('MR #45')

    const cleared = clearReviewJumpState(arrived, second.jumpId)
    expect(cleared.phase).toBe('idle')
    expect(cleared.jumpId).toBe(second.jumpId)
  })

  it('produces phased external attribution copy as wait duration increases', () => {
    expect(classifyReviewJumpWaitPhase(0)).toBe('fast')
    expect(classifyReviewJumpWaitPhase(REVIEW_JUMP_SLOW_THRESHOLD_MS)).toBe('slow')
    expect(classifyReviewJumpWaitPhase(REVIEW_JUMP_VERY_SLOW_THRESHOLD_MS)).toBe('very-slow')

    const launching = beginReviewJump(IDLE_REVIEW_JUMP_STATE, githubTarget, 10_000)
    const fastBanner = resolveReviewJumpBanner(launching)
    expect(fastBanner?.tone).toBe('neutral')
    expect(fastBanner?.message).toContain('GitHub')
    expect(fastBanner?.message).toContain('PR #1188')

    const slow = advanceReviewJumpElapsed(launching, 10_000 + REVIEW_JUMP_SLOW_THRESHOLD_MS + 500)
    const slowBanner = resolveReviewJumpBanner(slow)
    expect(slowBanner?.tone).toBe('warm')
    expect(slowBanner?.waitPhase).toBe('slow')
    expect(slowBanner?.detail).toContain('未卡顿')

    const verySlow = advanceReviewJumpElapsed(
      launching,
      10_000 + REVIEW_JUMP_VERY_SLOW_THRESHOLD_MS + 2_000
    )
    const verySlowBanner = resolveReviewJumpBanner(verySlow)
    expect(verySlowBanner?.tone).toBe('warm')
    expect(verySlowBanner?.waitPhase).toBe('very-slow')
    expect(verySlowBanner?.message).toContain('8s')

    const inline = resolveReviewItemInlineStatus(verySlow, githubTarget.itemKey)
    expect(inline.active).toBe(true)
    expect(inline.tone).toBe('warm')
    expect(inline.label).toContain('8s')
  })

  it('recovers cleanly on failure and allows immediate retry', () => {
    const launching = beginReviewJump(IDLE_REVIEW_JUMP_STATE, githubTarget, 1_000)
    const failed = transitionReviewJumpToFailed(launching, launching.jumpId, '网络超时')
    expect(failed.phase).toBe('failed')
    expect(failed.error).toBe('网络超时')

    const banner = resolveReviewJumpBanner(failed)
    expect(banner?.tone).toBe('danger')
    expect(banner?.detail).toBe('网络超时')

    const inline = resolveReviewItemInlineStatus(failed, githubTarget.itemKey)
    expect(inline.active).toBe(false)
    expect(inline.phase).toBe('failed')
    expect(inline.error).toBe('网络超时')

    // Retry is immediately permitted after failure.
    expect(canStartReviewJump(failed, githubTarget.itemKey)).toBe(true)
    const retried = beginReviewJump(failed, githubTarget, 5_000)
    expect(retried.phase).toBe('launching')
    expect(retried.jumpId).toBe(launching.jumpId + 1)
    expect(retried.error).toBeNull()
  })

  it('matches prototype document keys regardless of path separator', () => {
    const protoTarget: ReviewJumpTarget = {
      itemKey: 'proto-1',
      kind: 'prototype',
      label: 'review-prototype.html',
      documentKey: 'docs\\05-features\\pr-review-notify\\prototype\\review-prototype.html'
    }
    const launching = beginReviewJump(IDLE_REVIEW_JUMP_STATE, protoTarget, 1_000)
    const navigating = transitionReviewJumpToNavigating(launching, launching.jumpId, 1_200)
    expect(
      matchesReviewJumpTarget(navigating, 'prototype', {
        documentKey:
          'file:///D:/repo/docs/05-features/pr-review-notify/prototype/review-prototype.html'
      })
    ).toBe(true)
    expect(
      matchesReviewJumpTarget(navigating, 'prototype', {
        documentKey: 'file:///D:/repo/other-page.html'
      })
    ).toBe(false)
  })
})
