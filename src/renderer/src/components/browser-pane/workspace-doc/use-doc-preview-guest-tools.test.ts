// @vitest-environment happy-dom
//
// One id runs through this hook, and it is the browser page. A re-mint replaces the guest under
// that page rather than renaming the surface, so annotations stay addressable and the tool target
// keeps naming something main can resolve — the two used to be separate ids, and swapping them was
// invisible until a preview re-minted.
import { act, createElement, useRef } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const fixtures = vi.hoisted(() => ({
  grabAnnotations: {
    cancelPendingBrowserCapture: vi.fn(),
    selectedPayloads: [],
    pendingAnnotationPayload: null,
    grabIntent: null,
    startGrabIntent: vi.fn()
  },
  markup: { isActive: false, cancel: vi.fn() }
}))

const calls = vi.hoisted(() => ({
  annotationSend: [] as { browserTabId: string; reviewDocumentPath: string }[],
  grabAnnotations: [] as { browserTabId: string; toolTargetId: string }[],
  grabMode: [] as string[],
  viewportBridge: [] as { toolTargetId: string }[]
}))

vi.mock('@/components/browser-pane/annotate/delivery/use-browser-page-annotation-send', () => ({
  useBrowserPageAnnotationSend: (args: { browserTabId: string; reviewDocumentPath: string }) => {
    calls.annotationSend.push(args)
    return { browserAnnotations: [] }
  }
}))

vi.mock('@/components/browser-pane/annotate/grab/use-browser-page-grab-annotations', () => ({
  useBrowserPageGrabAnnotations: (args: { browserTabId: string; toolTargetId: string }) => {
    calls.grabAnnotations.push({
      browserTabId: args.browserTabId,
      toolTargetId: args.toolTargetId
    })
    return fixtures.grabAnnotations
  }
}))

vi.mock('@/components/browser-pane/annotate/capture/use-browser-page-markup-capture', () => ({
  useBrowserPageMarkupCapture: () => fixtures.markup
}))

vi.mock('@/components/browser-pane/annotate/grab/useGrabMode', () => ({
  useGrabMode: (toolTargetId: string) => {
    calls.grabMode.push(toolTargetId)
    return { state: 'idle' }
  }
}))

vi.mock('@/components/browser-pane/annotate/viewport/guest-annotation-viewport-bridge', () => ({
  syncGuestAnnotationViewportBridge: (args: { toolTargetId: string }) => {
    calls.viewportBridge.push({ toolTargetId: args.toolTargetId })
  }
}))

vi.mock('@/lib/keyboard/useShortcutLabel', () => ({
  useOptionalShortcutLabel: () => 'G'
}))

vi.mock('@/components/browser-pane/annotate/use-browser-grab-shortcuts', () => ({
  useBrowserGrabShortcuts: vi.fn()
}))

import { useDocPreviewGuestTools } from './use-doc-preview-guest-tools'

const PREVIEW_ID = 'browser-page-9f2c'
const FIRST_GRANT = 'a'.repeat(32)
const SECOND_GRANT = 'b'.repeat(32)

function Harness({ grantId }: { grantId: string | null }): null {
  const webviewRef = useRef(null)
  const containerRef = useRef(null)
  useDocPreviewGuestTools({
    previewId: PREVIEW_ID,
    worktreeId: 'wt-1',
    filePath: '/repo/doc.html',
    grantId,
    webviewRef: webviewRef as never,
    containerRef: containerRef as never,
    toolsReady: true,
    isActive: true,
    browserWorkspaceId: 'browser-workspace',
    chromeShortcutScope: 'focused',
    documentGeneration: 0
  })
  return null
}

let container: HTMLDivElement
let root: Root

function render(grantId: string | null): void {
  act(() => {
    root.render(createElement(Harness, { grantId }))
  })
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  calls.annotationSend.length = 0
  calls.grabAnnotations.length = 0
  calls.grabMode.length = 0
  calls.viewportBridge.length = 0
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

describe('useDocPreviewGuestTools ids', () => {
  it('names the browser page for annotations and tools, and nothing before a grant exists', () => {
    // Why an empty target and not the page id: before a grant exists no guest has committed to
    // this page, so naming it would park every tool request in the registration wait for a
    // document the reader may never get.
    render(null)
    expect(calls.grabMode.at(-1)).toBe('')
    expect(calls.grabAnnotations.at(-1)?.toolTargetId).toBe('')
    expect(calls.viewportBridge).toHaveLength(0)
    calls.grabAnnotations.length = 0

    render(FIRST_GRANT)

    expect(calls.annotationSend.at(-1)).toMatchObject({
      browserTabId: PREVIEW_ID,
      reviewDocumentPath: '/repo/doc.html'
    })
    expect(calls.grabAnnotations.at(-1)?.browserTabId).toBe(PREVIEW_ID)
    expect(calls.grabAnnotations.at(-1)?.toolTargetId).toBe(PREVIEW_ID)
    expect(calls.grabMode.at(-1)).toBe(PREVIEW_ID)

    // Why a re-mint is still worth checking with one id: main re-points the page at the
    // replacement guest, so the surface the reader is looking at must keep the same name through
    // it. A hook that rebuilt its target from the grant would orphan annotations under an id
    // nothing reads again.
    render(SECOND_GRANT)

    expect(new Set(calls.annotationSend.map((call) => call.browserTabId))).toEqual(
      new Set([PREVIEW_ID])
    )
    expect(new Set(calls.grabAnnotations.map((call) => call.toolTargetId))).toEqual(
      new Set([PREVIEW_ID])
    )
    expect(calls.viewportBridge.at(-1)?.toolTargetId).toBe(PREVIEW_ID)
  })
})
