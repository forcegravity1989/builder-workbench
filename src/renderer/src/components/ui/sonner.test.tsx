// @vitest-environment happy-dom
import { act, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { sonnerRenderSpy, mockState } = vi.hoisted(() => {
  const toasts: { id: string | number }[] = []
  return {
    sonnerRenderSpy: vi.fn(),
    mockState: { toasts }
  }
})

vi.mock('sonner', () => ({
  Toaster: (props: Record<string, unknown>) => {
    sonnerRenderSpy(props)
    return (
      <div
        data-sonner-toaster=""
        data-position={String(props.position ?? '')}
        data-offset={JSON.stringify(props.offset ?? null)}
      />
    )
  },
  useSonner: () => ({ toasts: mockState.toasts })
}))

vi.mock('@/store/index', () => ({
  useAppStore: (selector: (s: { settings: { theme: string } }) => unknown) =>
    selector({ settings: { theme: 'light' } })
}))

vi.mock('@/i18n/use-translate', () => ({
  useTranslate: () => (_key: string, fallback: string) => fallback
}))

vi.mock('@/lib/notifications/notification-card-layout-vars', () => ({
  useNotificationCardLayoutVarReader: () => {}
}))

vi.mock('@/diagnostics/telemetry/telemetry', () => ({
  track: vi.fn()
}))

import { Toaster } from './sonner'

describe('Toaster modal avoidance positioning', () => {
  beforeEach(() => {
    sonnerRenderSpy.mockReset()
    mockState.toasts = []
    document.body.removeAttribute('data-modal-overlay-open')
  })

  afterEach(() => {
    document.body.removeAttribute('data-modal-overlay-open')
  })

  it('uses bottom-right when no modal is open and switches to top-center when raised over a modal', () => {
    const { container, rerender } = render(<Toaster />)
    const toaster = () => container.querySelector('[data-sonner-toaster]')

    expect(toaster()?.getAttribute('data-position')).toBe('bottom-right')
    expect(toaster()?.getAttribute('data-offset')).toContain('"bottom"')

    // Open a modal dialog while no new toast has been raised yet: stays lowered at bottom-right.
    act(() => {
      document.body.setAttribute('data-modal-overlay-open', '')
    })
    rerender(<Toaster />)
    expect(toaster()?.getAttribute('data-position')).toBe('bottom-right')

    // Raising a new toast while the modal is open moves the stack to top-center so bottom-right
    // dialog submit buttons (e.g. "保存到群空间") are never occluded.
    act(() => {
      mockState.toasts = [{ id: 'sync-error-1' }]
    })
    rerender(<Toaster />)
    expect(toaster()?.getAttribute('data-position')).toBe('top-center')
    expect(toaster()?.getAttribute('data-offset')).toBe(JSON.stringify({ top: '1rem' }))

    // Closing the modal restores default bottom-right positioning.
    act(() => {
      document.body.removeAttribute('data-modal-overlay-open')
    })
    rerender(<Toaster />)
    expect(toaster()?.getAttribute('data-position')).toBe('bottom-right')
  })
})
