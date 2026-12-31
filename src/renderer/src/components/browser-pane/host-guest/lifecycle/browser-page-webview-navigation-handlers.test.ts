// @vitest-environment happy-dom
import type { MutableRefObject } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store/index'
import { ORCA_BROWSER_BLANK_URL } from '../../../../../../shared/browser/browser-blank-page'
import { BROWSER_GUEST_RECOVERY_ERROR_CODE } from '../recovery/browser-page-guest-recovery'
import { shouldAutoCloseOnScriptBlankNavigation } from './browser-page-script-blank-close'
import { createBrowserPageWebviewNavigationHandlers } from './browser-page-webview-navigation-handlers'

const guest = vi.hoisted(() => ({ url: 'https://example.com/inbox' }))

vi.mock('../metadata/browser-guest-metadata-cache', () => ({
  cachedBrowserGuestMetadata: () => ({ url: guest.url })
}))

const INITIAL_HISTORY = useAppStore.getState().browserUrlHistory

beforeEach(() => {
  useAppStore.setState({ browserUrlHistory: [] })
  guest.url = 'https://example.com/inbox'
})

afterEach(() => {
  useAppStore.setState({ browserUrlHistory: INITIAL_HISTORY })
})

function ref<T>(current: T): MutableRefObject<T> {
  return { current }
}

function createHandlers() {
  return createBrowserPageWebviewNavigationHandlers({
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the guest metadata cache is mocked, so the handlers never read the element.
    webview: {} as Electron.WebviewTag,
    browserTabId: 'page-1',
    browserTabUrl: guest.url,
    invalidateBrowserAnnotationDocumentRef: ref(vi.fn()),
    recoveryNavigationValidationRef: ref(null),
    activeLoadFailureRef: ref(null),
    lastKnownWebviewUrlRef: ref<string | null>(null),
    addressBarInputRef: ref(null),
    onSetUrlRef: ref(vi.fn()),
    onUpdatePageStateRef: ref(vi.fn()),
    addBrowserHistoryEntryRef: ref(useAppStore.getState().addBrowserHistoryEntry),
    faviconUrlRef: ref(null),
    setAddressBarValue: vi.fn(),
    annotationViewportBridgeTokenRef: ref(''),
    setBrowserOverlayViewport: vi.fn()
  })
}

function visits(url: string): number | undefined {
  return useAppStore.getState().browserUrlHistory.find((entry) => entry.url === url)?.visitCount
}

describe('history visits from webview events', () => {
  it.each([
    {
      name: 'one load with four title changes',
      loads: 1,
      titles: 4,
      visits: 1
    },
    { name: 'two loads with title changes', loads: 2, titles: 3, visits: 2 }
  ])('$name counts $visits visit(s)', ({ loads, titles, visits: expected }) => {
    const handlers = createHandlers()
    for (let load = 0; load < loads; load++) {
      handlers.handleFullDidNavigate({ url: guest.url })
      for (let title = 0; title < titles; title++) {
        handlers.handleTitleUpdate({ title: `Inbox (${title})` })
      }
    }
    expect(visits(guest.url)).toBe(expected)
  })

  it('renames the row on a later title change', () => {
    const handlers = createHandlers()
    handlers.handleFullDidNavigate({ url: guest.url })
    handlers.handleTitleUpdate({ title: 'Inbox' })
    handlers.handleTitleUpdate({ title: 'Inbox (3)' })
    expect(useAppStore.getState().browserUrlHistory[0]?.title).toBe('Inbox (3)')
  })

  it('counts a route change inside the page once, like a load', () => {
    const handlers = createHandlers()
    handlers.handleFullDidNavigate({ url: guest.url })
    handlers.handleTitleUpdate({ title: 'Inbox' })
    guest.url = 'https://example.com/sent'
    handlers.handleDidNavigateInPage({ url: guest.url })
    handlers.handleTitleUpdate({ title: 'Sent' })
    handlers.handleTitleUpdate({ title: 'Sent (1)' })
    expect([visits('https://example.com/inbox'), visits(guest.url)]).toEqual([1, 1])
  })

  it('does not count an in-page event that keeps the same URL', () => {
    const handlers = createHandlers()
    handlers.handleFullDidNavigate({ url: guest.url })
    handlers.handleTitleUpdate({ title: 'Inbox' })
    handlers.handleDidNavigateInPage({ url: guest.url })
    handlers.handleTitleUpdate({ title: 'Inbox (1)' })
    expect(visits(guest.url)).toBe(1)
  })
})

describe('script navigation to about:blank auto-close', () => {
  function createAutoCloseHarness(options?: {
    initialUrl?: string
    settled?: boolean
    docLocation?: boolean
    attachPending?: boolean
    attachWaiting?: boolean
    guestRecoveryPending?: boolean
    recoveryValidation?: boolean
    hasLoadError?: boolean
    hostInitiatedBlank?: boolean
    closeResult?: boolean
  }) {
    const onSetUrl = vi.fn()
    const onScriptBlankAutoClose = vi.fn(() => options?.closeResult ?? true)
    guest.url = options?.initialUrl ?? ORCA_BROWSER_BLANK_URL
    const settledHttpDocumentRef = ref(options?.settled ?? false)
    const hostInitiatedBlankNavigationRef = ref(options?.hostInitiatedBlank ?? false)
    const guestRecoveryPendingRef = ref(options?.guestRecoveryPending ?? false)
    const lastKnownWebviewUrlRef = ref<string | null>(options?.initialUrl ?? null)
    const dataset: Record<string, string> = {}
    if (options?.attachPending) {
      dataset.orcaAttachPending = 'true'
    }
    if (options?.attachWaiting) {
      dataset.orcaAttachWaiting = 'true'
    }
    const handlers = createBrowserPageWebviewNavigationHandlers({
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only dataset is read by the navigation handlers in this test.
      webview: { dataset } as unknown as Electron.WebviewTag,
      browserTabId: 'page-1',
      browserTabUrl: options?.initialUrl ?? ORCA_BROWSER_BLANK_URL,
      invalidateBrowserAnnotationDocumentRef: ref(vi.fn()),
      recoveryNavigationValidationRef: ref(
        options?.recoveryValidation
          ? { committed: false, started: true, targetUrl: 'https://example.com/app' }
          : null
      ),
      activeLoadFailureRef: ref(
        options?.hasLoadError
          ? {
              code: BROWSER_GUEST_RECOVERY_ERROR_CODE,
              description: 'recovery',
              validatedUrl: 'https://example.com/app'
            }
          : null
      ),
      lastKnownWebviewUrlRef,
      addressBarInputRef: ref(null),
      onSetUrlRef: ref(onSetUrl),
      onUpdatePageStateRef: ref(vi.fn()),
      addBrowserHistoryEntryRef: ref(useAppStore.getState().addBrowserHistoryEntry),
      faviconUrlRef: ref(null),
      setAddressBarValue: vi.fn(),
      annotationViewportBridgeTokenRef: ref(''),
      setBrowserOverlayViewport: vi.fn(),
      settledHttpDocumentRef,
      hostInitiatedBlankNavigationRef,
      guestRecoveryPendingRef,
      isDocLocation: () => options?.docLocation ?? false,
      onScriptBlankAutoClose
    })
    return {
      handlers,
      onSetUrl,
      onScriptBlankAutoClose,
      settledHttpDocumentRef,
      hostInitiatedBlankNavigationRef
    }
  }

  it('auto-closes a settled http(s) tab when page script navigates to about:blank', () => {
    const { handlers, onSetUrl, onScriptBlankAutoClose } = createAutoCloseHarness({
      initialUrl: 'https://example.com/detail',
      settled: true
    })
    const closed = handlers.handleFullDidNavigate({ url: 'about:blank', isMainFrame: true })
    expect(closed).toBe(true)
    expect(onScriptBlankAutoClose).toHaveBeenCalledWith('page-1')
    expect(onSetUrl).not.toHaveBeenCalled()
  })

  it('does not close a newly opened blank New Tab', () => {
    const { handlers, onScriptBlankAutoClose } = createAutoCloseHarness({
      initialUrl: ORCA_BROWSER_BLANK_URL,
      settled: false
    })
    expect(handlers.handleFullDidNavigate({ url: 'about:blank', isMainFrame: true })).toBe(false)
    expect(handlers.handleFullDidNavigate({ url: ORCA_BROWSER_BLANK_URL, isMainFrame: true })).toBe(
      false
    )
    expect(onScriptBlankAutoClose).not.toHaveBeenCalled()
  })

  it('protects docLocation, attach-pending, crash-recovery, and load-error states', () => {
    for (const guard of [
      { docLocation: true },
      { attachPending: true },
      { attachWaiting: true },
      { guestRecoveryPending: true },
      { recoveryValidation: true },
      { hasLoadError: true }
    ]) {
      const { handlers, onScriptBlankAutoClose } = createAutoCloseHarness({
        initialUrl: 'https://example.com/detail',
        settled: true,
        ...guard
      })
      expect(handlers.handleFullDidNavigate({ url: 'about:blank', isMainFrame: true })).toBe(false)
      expect(onScriptBlankAutoClose).not.toHaveBeenCalled()
    }
  })

  it('protects OAuth/SSO intermediate navigation where a new http(s) load has not settled', () => {
    const { handlers, onScriptBlankAutoClose, settledHttpDocumentRef } = createAutoCloseHarness({
      initialUrl: 'https://app.example.com/home',
      settled: true
    })
    handlers.handleDidStartNavigation(
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: handler reads only url, isMainFrame, and isInPlace in this test.
      {
        url: 'https://sso.example.com/oauth/authorize',
        isMainFrame: true,
        isInPlace: false
      } as Electron.DidStartNavigationEvent
    )
    expect(settledHttpDocumentRef.current).toBe(false)
    expect(handlers.handleFullDidNavigate({ url: 'about:blank', isMainFrame: true })).toBe(false)
    expect(onScriptBlankAutoClose).not.toHaveBeenCalled()
  })

  it('protects user-initiated address bar navigation to about:blank and normal navigations away', () => {
    const { handlers, onScriptBlankAutoClose, hostInitiatedBlankNavigationRef } =
      createAutoCloseHarness({
        initialUrl: 'https://example.com/detail',
        settled: true,
        hostInitiatedBlank: true
      })
    expect(handlers.handleFullDidNavigate({ url: 'about:blank', isMainFrame: true })).toBe(false)
    expect(hostInitiatedBlankNavigationRef.current).toBe(false)
    expect(onScriptBlankAutoClose).not.toHaveBeenCalled()

    const normal = createAutoCloseHarness({
      initialUrl: 'https://example.com/detail',
      settled: true
    })
    expect(
      normal.handlers.handleFullDidNavigate({ url: 'https://example.com/next', isMainFrame: true })
    ).toBe(false)
    expect(normal.onScriptBlankAutoClose).not.toHaveBeenCalled()
  })

  it('ignores subframe about:blank and falls back to normal navigation when close is refused', () => {
    expect(
      shouldAutoCloseOnScriptBlankNavigation({
        targetUrl: 'about:blank',
        isMainFrame: false,
        previousCommittedUrl: 'https://example.com/detail',
        hasSettledHttpDocument: true,
        isDocLocation: false,
        isAttachPending: false,
        isGuestRecoveryPending: false,
        hasActiveLoadFailure: false,
        isHostInitiatedBlankNavigation: false
      })
    ).toBe(false)

    const { handlers, onSetUrl, onScriptBlankAutoClose } = createAutoCloseHarness({
      initialUrl: 'https://example.com/detail',
      settled: true,
      closeResult: false
    })
    expect(handlers.handleFullDidNavigate({ url: 'about:blank', isMainFrame: true })).toBe(false)
    expect(onScriptBlankAutoClose).toHaveBeenCalledOnce()
    expect(onSetUrl).toHaveBeenCalledWith('page-1', 'about:blank', { preserveLoadError: false })
  })

  it('auto-closes an http(s) page after dom-ready even before did-stop-loading finishes', () => {
    const { handlers, onSetUrl, onScriptBlankAutoClose, settledHttpDocumentRef } =
      createAutoCloseHarness({
        initialUrl: 'https://example.com/slow-detail',
        settled: false
      })
    expect(settledHttpDocumentRef.current).toBe(false)
    handlers.handleDomReadyNavigationSettlement()
    expect(settledHttpDocumentRef.current).toBe(true)
    expect(handlers.handleFullDidNavigate({ url: 'about:blank', isMainFrame: true })).toBe(true)
    expect(onScriptBlankAutoClose).toHaveBeenCalledWith('page-1')
    expect(onSetUrl).not.toHaveBeenCalled()
  })

  it('does not mark blank, load-error, or recovery pages settled on dom-ready', () => {
    for (const guard of [
      { initialUrl: ORCA_BROWSER_BLANK_URL },
      { initialUrl: 'https://example.com/detail', hasLoadError: true },
      { initialUrl: 'https://example.com/detail', guestRecoveryPending: true },
      { initialUrl: 'https://example.com/detail', recoveryValidation: true }
    ]) {
      const { handlers, onScriptBlankAutoClose, settledHttpDocumentRef } = createAutoCloseHarness({
        settled: false,
        ...guard
      })
      handlers.handleDomReadyNavigationSettlement()
      expect(settledHttpDocumentRef.current).toBe(false)
      expect(handlers.handleFullDidNavigate({ url: 'about:blank', isMainFrame: true })).toBe(false)
      expect(onScriptBlankAutoClose).not.toHaveBeenCalled()
    }
  })
})
