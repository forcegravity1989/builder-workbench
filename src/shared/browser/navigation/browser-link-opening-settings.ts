export type BrowserLinkOpenAs = 'split' | 'tab'

export type BrowserLinkOpeningSettings = {
  /** Links from Orca surfaces join the browser without taking focus from the pane they came from. */
  openLinksInAppInBackground?: boolean
  /** Split opens a link's browser tab beside its pane, tab in its group; optional for profiles saved before it existed. */
  openLinksInAppPlacement?: BrowserLinkOpenAs
  /** Legacy Workbench mirror kept in sync with openLinksInAppPlacement for existing profiles. */
  openLinksAndPreviewsInSideTab?: boolean
}

export type SyncedBrowserLinkPlacementSettings = {
  openLinksInAppPlacement: BrowserLinkOpenAs
  openLinksAndPreviewsInSideTab: boolean
}

function isBrowserLinkOpenAs(value: unknown): value is BrowserLinkOpenAs {
  return value === 'split' || value === 'tab'
}

export function syncBrowserLinkPlacementSettings(
  placement: BrowserLinkOpenAs
): SyncedBrowserLinkPlacementSettings {
  return {
    openLinksInAppPlacement: placement,
    openLinksAndPreviewsInSideTab: placement === 'split'
  }
}

export function resolveBrowserLinkPlacement(
  settings:
    | Pick<BrowserLinkOpeningSettings, 'openLinksInAppPlacement' | 'openLinksAndPreviewsInSideTab'>
    | null
    | undefined,
  defaultPlacement: BrowserLinkOpenAs = 'split'
): BrowserLinkOpenAs {
  if (isBrowserLinkOpenAs(settings?.openLinksInAppPlacement)) {
    return settings.openLinksInAppPlacement
  }
  if (typeof settings?.openLinksAndPreviewsInSideTab === 'boolean') {
    return settings.openLinksAndPreviewsInSideTab ? 'split' : 'tab'
  }
  return defaultPlacement
}

export function normalizeLoadedLinkPlacementSettings(
  stored:
    | Pick<BrowserLinkOpeningSettings, 'openLinksInAppPlacement' | 'openLinksAndPreviewsInSideTab'>
    | null
    | undefined,
  options: { defaultPlacement: BrowserLinkOpenAs }
): SyncedBrowserLinkPlacementSettings {
  if (options.defaultPlacement === 'tab') {
    // Workbench profiles saved during #1115/#1127 only updated openLinksAndPreviewsInSideTab while
    // openLinksInAppPlacement stayed at upstream's 'split' default. Once synced on write, both match.
    if (typeof stored?.openLinksAndPreviewsInSideTab === 'boolean') {
      return syncBrowserLinkPlacementSettings(
        stored.openLinksAndPreviewsInSideTab ? 'split' : 'tab'
      )
    }
    if (isBrowserLinkOpenAs(stored?.openLinksInAppPlacement)) {
      return syncBrowserLinkPlacementSettings(stored.openLinksInAppPlacement)
    }
    return syncBrowserLinkPlacementSettings('tab')
  }
  const placement = isBrowserLinkOpenAs(stored?.openLinksInAppPlacement)
    ? stored.openLinksInAppPlacement
    : 'split'
  return syncBrowserLinkPlacementSettings(placement)
}

export function normalizeLinkPlacementUpdate(
  updates: Partial<
    Pick<BrowserLinkOpeningSettings, 'openLinksInAppPlacement' | 'openLinksAndPreviewsInSideTab'>
  >
): Partial<SyncedBrowserLinkPlacementSettings> {
  if (isBrowserLinkOpenAs(updates.openLinksInAppPlacement)) {
    return syncBrowserLinkPlacementSettings(updates.openLinksInAppPlacement)
  }
  if (typeof updates.openLinksAndPreviewsInSideTab === 'boolean') {
    return syncBrowserLinkPlacementSettings(updates.openLinksAndPreviewsInSideTab ? 'split' : 'tab')
  }
  return {}
}

/** Explicit group targets stay strict; this only replaces automatic split-beside placement. */
export function opensLinksAsTab(
  settings: Pick<BrowserLinkOpeningSettings, 'openLinksInAppPlacement'> | null | undefined
): boolean {
  return settings?.openLinksInAppPlacement === 'tab'
}
