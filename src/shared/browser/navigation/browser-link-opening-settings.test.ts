import { describe, expect, it } from 'vitest'
import {
  normalizeLinkPlacementUpdate,
  normalizeLoadedLinkPlacementSettings,
  opensLinksAsTab,
  resolveBrowserLinkPlacement,
  syncBrowserLinkPlacementSettings
} from './browser-link-opening-settings'

describe('browser-link-opening-settings', () => {
  it('defaults Workbench profiles to tab and upstream Orca profiles to split', () => {
    expect(normalizeLoadedLinkPlacementSettings(undefined, { defaultPlacement: 'tab' })).toEqual({
      openLinksInAppPlacement: 'tab',
      openLinksAndPreviewsInSideTab: false
    })
    expect(normalizeLoadedLinkPlacementSettings(undefined, { defaultPlacement: 'split' })).toEqual({
      openLinksInAppPlacement: 'split',
      openLinksAndPreviewsInSideTab: true
    })
  })

  it('migrates legacy Workbench profiles where openLinksInAppPlacement stayed at split default', () => {
    expect(
      normalizeLoadedLinkPlacementSettings(
        { openLinksInAppPlacement: 'split', openLinksAndPreviewsInSideTab: false },
        { defaultPlacement: 'tab' }
      )
    ).toEqual({
      openLinksInAppPlacement: 'tab',
      openLinksAndPreviewsInSideTab: false
    })

    expect(
      normalizeLoadedLinkPlacementSettings(
        { openLinksInAppPlacement: 'split', openLinksAndPreviewsInSideTab: true },
        { defaultPlacement: 'tab' }
      )
    ).toEqual({
      openLinksInAppPlacement: 'split',
      openLinksAndPreviewsInSideTab: true
    })
  })

  it('keeps openLinksInAppPlacement and openLinksAndPreviewsInSideTab bidirectionally synced on writes', () => {
    expect(normalizeLinkPlacementUpdate({ openLinksInAppPlacement: 'tab' })).toEqual(
      syncBrowserLinkPlacementSettings('tab')
    )
    expect(normalizeLinkPlacementUpdate({ openLinksInAppPlacement: 'split' })).toEqual(
      syncBrowserLinkPlacementSettings('split')
    )
    expect(normalizeLinkPlacementUpdate({ openLinksAndPreviewsInSideTab: false })).toEqual({
      openLinksInAppPlacement: 'tab',
      openLinksAndPreviewsInSideTab: false
    })
    expect(normalizeLinkPlacementUpdate({ openLinksAndPreviewsInSideTab: true })).toEqual({
      openLinksInAppPlacement: 'split',
      openLinksAndPreviewsInSideTab: true
    })
  })

  it('resolves placement with upstream primary semantics and legacy fallback', () => {
    expect(resolveBrowserLinkPlacement({ openLinksInAppPlacement: 'tab' }, 'split')).toBe('tab')
    expect(resolveBrowserLinkPlacement({ openLinksInAppPlacement: 'split' }, 'tab')).toBe('split')
    expect(resolveBrowserLinkPlacement({ openLinksAndPreviewsInSideTab: false }, 'split')).toBe(
      'tab'
    )
    expect(resolveBrowserLinkPlacement({ openLinksAndPreviewsInSideTab: true }, 'tab')).toBe(
      'split'
    )
    expect(opensLinksAsTab(syncBrowserLinkPlacementSettings('tab'))).toBe(true)
    expect(opensLinksAsTab(syncBrowserLinkPlacementSettings('split'))).toBe(false)
  })
})
