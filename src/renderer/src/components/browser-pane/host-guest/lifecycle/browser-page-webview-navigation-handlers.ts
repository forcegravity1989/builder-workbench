import { cachedBrowserGuestMetadata } from '../metadata/browser-guest-metadata-cache'
import { useAppStore } from '@/store'
import { isWorkbenchShell } from '@/workbench/is-workbench-shell'
import type { Dispatch, MutableRefObject, RefObject, SetStateAction } from 'react'
import type { BrowserSlice } from '@/store/slices/browser/browser-slice-contract'
import {
  normalizeBrowserNavigationUrl,
  redactKagiSessionToken
} from '../../../../../../shared/browser/navigation/browser-url'
import type { BrowserLoadError } from '../../../../../../shared/browser/workspaces/browser-workspace-types'
import { ORCA_BROWSER_BLANK_URL } from '../../../../../../shared/browser/browser-blank-page'
import { BROWSER_GUEST_RECOVERY_ERROR_CODE } from '../recovery/browser-page-guest-recovery'
import {
  isHttpOrHttpsUrl,
  isScriptBlankNavigationUrl,
  shouldAutoCloseOnScriptBlankNavigation
} from './browser-page-script-blank-close'
import { closeBrowserPageAfterScriptBlankNavigation } from './browser-page-window-close'
import { rememberLiveBrowserUrl } from '../../describe-page/live-browser-url-registry'
import {
  INITIAL_BROWSER_OVERLAY_VIEWPORT,
  type BrowserOverlayViewport
} from '../../describe-page/browser-annotation-geometry'
import { consumeBrowserAnnotationViewportMessage } from '../../annotate/viewport/browser-annotation-viewport-message'
import { getBrowserDisplayTitle } from '../../../../../../shared/browser/browser-display-title'
import { isChromiumErrorPage, toDisplayUrl } from '../../describe-page/browser-page-url-display'
import {
  browserNavigationLeavesFaviconOrigin,
  pickDisplayableFaviconUrl
} from '../../../../../../shared/browser/browser-favicon-url'
import {
  applyBrowserExtensionPageFavicon,
  isChromeExtensionPageUrl
} from '../metadata/browser-extension-page-favicon'
import type {
  BrowserPageNavigateEvent,
  BrowserPageRecoveryNavigationValidation,
  BrowserPageUrlSetter,
  BrowserTabPageState
} from '../../describe-page/browser-page-types'

export type BrowserPageWebviewNavigationHandlersArgs = {
  webview: Electron.WebviewTag
  browserTabId: string
  browserTabUrl: string
  invalidateBrowserAnnotationDocumentRef: MutableRefObject<(newDocument?: boolean) => void>
  recoveryNavigationValidationRef: MutableRefObject<BrowserPageRecoveryNavigationValidation | null>
  activeLoadFailureRef: MutableRefObject<BrowserLoadError | null>
  lastKnownWebviewUrlRef: MutableRefObject<string | null>
  addressBarInputRef: RefObject<HTMLInputElement | null>
  onSetUrlRef: MutableRefObject<BrowserPageUrlSetter>
  onUpdatePageStateRef: MutableRefObject<(tabId: string, updates: BrowserTabPageState) => void>
  addBrowserHistoryEntryRef: MutableRefObject<BrowserSlice['addBrowserHistoryEntry']>
  faviconUrlRef: MutableRefObject<string | null>
  setAddressBarValue: Dispatch<SetStateAction<string>>
  annotationViewportBridgeTokenRef: MutableRefObject<string>
  setBrowserOverlayViewport: Dispatch<SetStateAction<BrowserOverlayViewport>>
  settledHttpDocumentRef?: MutableRefObject<boolean>
  hostInitiatedBlankNavigationRef?: MutableRefObject<boolean>
  guestRecoveryPendingRef?: MutableRefObject<boolean>
  isDocLocation?: () => boolean
  onScriptBlankAutoClose?: (pageId: string) => boolean
}

export type BrowserPageWebviewNavigationHandlers = {
  handleDidStartNavigation: (event: Electron.DidStartNavigationEvent) => void
  handleDidRedirectNavigation: (event: Electron.DidRedirectNavigationEvent) => void
  handleFullDidNavigate: (event: BrowserPageNavigateEvent) => boolean
  handleDidNavigateInPage: (event: BrowserPageNavigateEvent) => void
  handleDomReadyNavigationSettlement: () => void
  handleTitleUpdate: (event: { title?: string }) => void
  handleFaviconUpdate: (event: { favicons?: string[] }) => void
  handleAnnotationViewportMessage: (event: { message?: string }) => void
}

/** Observe main-document starts, including page-initiated navigation; did-start-loading also includes iframe loads. */
export function isPageDocumentNavigationStart(event: {
  isMainFrame: boolean
  isInPlace: boolean
}): boolean {
  return event.isMainFrame && !event.isInPlace
}

export function createBrowserPageWebviewNavigationHandlers({
  webview,
  browserTabId,
  browserTabUrl,
  invalidateBrowserAnnotationDocumentRef,
  recoveryNavigationValidationRef,
  activeLoadFailureRef,
  lastKnownWebviewUrlRef,
  addressBarInputRef,
  onSetUrlRef,
  onUpdatePageStateRef,
  addBrowserHistoryEntryRef,
  faviconUrlRef,
  setAddressBarValue,
  annotationViewportBridgeTokenRef,
  setBrowserOverlayViewport,
  settledHttpDocumentRef,
  hostInitiatedBlankNavigationRef,
  guestRecoveryPendingRef,
  isDocLocation,
  onScriptBlankAutoClose = closeBrowserPageAfterScriptBlankNavigation
}: BrowserPageWebviewNavigationHandlersArgs): BrowserPageWebviewNavigationHandlers {
  const invalidateDocument = (newDocument = false): void => {
    if (isWorkbenchShell()) {
      useAppStore.getState().clearBrowserPageAnnotations(browserTabId)
    }
    invalidateBrowserAnnotationDocumentRef.current(newDocument)
  }

  let visitPending = true
  const clearFaviconIfOriginChanges = (
    event: Electron.DidStartNavigationEvent | Electron.DidRedirectNavigationEvent
  ): void => {
    if (!event.isMainFrame || event.isInPlace || !event.url) {
      return
    }
    const browserStartedUrl = redactKagiSessionToken(event.url)
    const startedUrl = normalizeBrowserNavigationUrl(browserStartedUrl) ?? browserStartedUrl
    if (isHttpOrHttpsUrl(startedUrl) && settledHttpDocumentRef) {
      settledHttpDocumentRef.current = false
    }
    // The cached committed URL still describes the departing document after src receives a destination.
    const committedUrl = cachedBrowserGuestMetadata(webview)?.url ?? null
    if (browserNavigationLeavesFaviconOrigin(committedUrl, startedUrl)) {
      faviconUrlRef.current = null
      onUpdatePageStateRef.current(browserTabId, { faviconUrl: null })
    }
  }

  const handleDidStartNavigation = (event: Electron.DidStartNavigationEvent): void => {
    if (!isPageDocumentNavigationStart(event) || !event.url) {
      return
    }
    const browserStartedUrl = redactKagiSessionToken(event.url)
    const startedUrl = normalizeBrowserNavigationUrl(browserStartedUrl) ?? browserStartedUrl
    if (isHttpOrHttpsUrl(startedUrl) && settledHttpDocumentRef) {
      settledHttpDocumentRef.current = false
    }
    let committedUrl = cachedBrowserGuestMetadata(webview)?.url ?? null
    if (committedUrl === null) {
      try {
        committedUrl = webview.getURL() || null
      } catch {
        // An unattached guest has no committed document to retain.
      }
    }
    const committedDocument = committedUrl ? redactKagiSessionToken(committedUrl) : null
    const normalizedCommittedDocument = committedDocument
      ? (normalizeBrowserNavigationUrl(committedDocument) ?? committedDocument)
      : null
    if (normalizedCommittedDocument?.split('#')[0] !== startedUrl.split('#')[0]) {
      invalidateDocument(true)
    } else if (normalizedCommittedDocument === startedUrl) {
      invalidateBrowserAnnotationDocumentRef.current(true)
    }
    setBrowserOverlayViewport(INITIAL_BROWSER_OVERLAY_VIEWPORT)
    const pendingRecoveryNavigation = recoveryNavigationValidationRef.current
    if (pendingRecoveryNavigation?.targetUrl === startedUrl) {
      pendingRecoveryNavigation.started = true
    }
    // Clear only across origins; same-site loads may never reannounce an unchanged favicon list.
    clearFaviconIfOriginChanges(event)
  }

  const handleDidRedirectNavigation = (event: Electron.DidRedirectNavigationEvent): void => {
    clearFaviconIfOriginChanges(event)
  }

  const handleDidNavigate = (
    event: { url?: string; isMainFrame?: boolean },
    persistUrl = true,
    preserveLoadError = false
  ): boolean => {
    if (event.isMainFrame === false) {
      return false
    }
    const currentUrl = event.url ?? cachedBrowserGuestMetadata(webview)?.url ?? 'about:blank'
    if (isChromiumErrorPage(currentUrl)) {
      return false
    }
    const browserModelUrl = redactKagiSessionToken(currentUrl)
    const normalizedBrowserModelUrl =
      normalizeBrowserNavigationUrl(browserModelUrl) ?? browserModelUrl
    // In-place route changes swap content, but fragment-only updates (scroll spies, anchors) keep the layout.
    if (lastKnownWebviewUrlRef.current?.split('#')[0] !== normalizedBrowserModelUrl.split('#')[0]) {
      invalidateDocument()
    }
    const urlChanged = lastKnownWebviewUrlRef.current !== normalizedBrowserModelUrl
    lastKnownWebviewUrlRef.current = normalizedBrowserModelUrl
    rememberLiveBrowserUrl(browserTabId, browserModelUrl)
    // Why: don't overwrite in-progress typing (see above).
    if (document.activeElement !== addressBarInputRef.current) {
      setAddressBarValue(toDisplayUrl(browserModelUrl))
    }
    if (persistUrl && urlChanged) {
      onSetUrlRef.current(browserTabId, browserModelUrl, { preserveLoadError })
    }
    return urlChanged
  }

  const currentGuestUrl = (): string | null => cachedBrowserGuestMetadata(webview)?.url ?? null
  const showExtensionPageFavicon = (): void => {
    applyBrowserExtensionPageFavicon(
      browserTabId,
      () => isChromeExtensionPageUrl(currentGuestUrl()),
      (icon) => {
        faviconUrlRef.current = icon
        onUpdatePageStateRef.current(browserTabId, { faviconUrl: icon })
      }
    )
  }

  const handleFullDidNavigate = (event: { url?: string; isMainFrame?: boolean }): boolean => {
    if (event.isMainFrame !== false) {
      const targetUrl = event.url ?? cachedBrowserGuestMetadata(webview)?.url ?? null
      const isBlankTarget =
        isScriptBlankNavigationUrl(targetUrl) || targetUrl === ORCA_BROWSER_BLANK_URL
      if (isBlankTarget && hostInitiatedBlankNavigationRef?.current) {
        hostInitiatedBlankNavigationRef.current = false
        if (settledHttpDocumentRef) {
          settledHttpDocumentRef.current = false
        }
      } else if (
        shouldAutoCloseOnScriptBlankNavigation({
          targetUrl,
          isMainFrame: event.isMainFrame,
          previousCommittedUrl: lastKnownWebviewUrlRef.current,
          hasSettledHttpDocument: settledHttpDocumentRef?.current ?? false,
          isDocLocation: isDocLocation?.() ?? false,
          isAttachPending: Boolean(
            webview.dataset?.orcaAttachPending || webview.dataset?.orcaAttachWaiting
          ),
          isGuestRecoveryPending: Boolean(
            guestRecoveryPendingRef?.current || recoveryNavigationValidationRef.current
          ),
          hasActiveLoadFailure: Boolean(activeLoadFailureRef.current),
          isHostInitiatedBlankNavigation: Boolean(hostInitiatedBlankNavigationRef?.current)
        }) &&
        onScriptBlankAutoClose(browserTabId)
      ) {
        if (settledHttpDocumentRef) {
          settledHttpDocumentRef.current = false
        }
        return true
      } else if (!isHttpOrHttpsUrl(targetUrl) && settledHttpDocumentRef) {
        settledHttpDocumentRef.current = false
      }
    }
    if (event.isMainFrame !== false && isChromeExtensionPageUrl(event.url)) {
      showExtensionPageFavicon()
    }
    const pendingRecoveryNavigation = recoveryNavigationValidationRef.current
    if (event.isMainFrame !== false && pendingRecoveryNavigation?.started) {
      pendingRecoveryNavigation.committed = true
    }
    const preserveRecoveryError =
      activeLoadFailureRef.current?.code === BROWSER_GUEST_RECOVERY_ERROR_CODE
    if (!preserveRecoveryError) {
      activeLoadFailureRef.current = null
    }
    visitPending = true
    handleDidNavigate(event, true, preserveRecoveryError)
    return false
  }

  const handleDidNavigateInPage = (event: { url?: string; isMainFrame?: boolean }): void => {
    const preserveRecoveryError =
      activeLoadFailureRef.current?.code === BROWSER_GUEST_RECOVERY_ERROR_CODE
    if (handleDidNavigate(event, !preserveRecoveryError)) {
      visitPending = true
    }
  }

  const handleDomReadyNavigationSettlement = (): void => {
    if (!settledHttpDocumentRef) {
      return
    }
    if (
      activeLoadFailureRef.current ||
      guestRecoveryPendingRef?.current ||
      recoveryNavigationValidationRef.current
    ) {
      return
    }
    const metadata = cachedBrowserGuestMetadata(webview)
    if (metadata?.loadError || metadata?.hasCertificateFailure || metadata?.errorPage) {
      return
    }
    const committedUrl = metadata?.url || lastKnownWebviewUrlRef.current
    if (committedUrl && isHttpOrHttpsUrl(redactKagiSessionToken(committedUrl))) {
      settledHttpDocumentRef.current = true
    }
  }

  const handleTitleUpdate = (event: { title?: string }): void => {
    const currentUrl = cachedBrowserGuestMetadata(webview)?.url || browserTabUrl
    const browserModelUrl = redactKagiSessionToken(currentUrl)
    const title = getBrowserDisplayTitle(event.title, browserModelUrl)
    addBrowserHistoryEntryRef.current(browserModelUrl, title, faviconUrlRef.current, {
      bump: visitPending
    })
    visitPending = false
  }

  const handleFaviconUpdate = (event: { favicons?: string[] }): void => {
    const favicon = pickDisplayableFaviconUrl(event.favicons)
    if (!favicon && isChromeExtensionPageUrl(currentGuestUrl())) {
      showExtensionPageFavicon()
      return
    }
    faviconUrlRef.current = favicon
    onUpdatePageStateRef.current(browserTabId, { faviconUrl: faviconUrlRef.current })
  }

  const handleAnnotationViewportMessage = (event: { message?: string }): void => {
    consumeBrowserAnnotationViewportMessage(
      event,
      annotationViewportBridgeTokenRef.current,
      setBrowserOverlayViewport
    )
  }

  return {
    handleDidStartNavigation,
    handleDidRedirectNavigation,
    handleFullDidNavigate,
    handleDidNavigateInPage,
    handleDomReadyNavigationSettlement,
    handleTitleUpdate,
    handleFaviconUpdate,
    handleAnnotationViewportMessage
  }
}
