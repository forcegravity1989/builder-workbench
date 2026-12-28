import { describe, expect, it } from 'vitest'
import {
  isBrowserStandaloneAnnotateButtonEnabled,
  shouldShowBrowserStandaloneAnnotateButton
} from '@/workbench/browser/annotate-shortcut-toggle'

describe('browser standalone annotate button toggle policy', () => {
  it('defaults on in Monica and off in vanilla Orca when unset', () => {
    expect(isBrowserStandaloneAnnotateButtonEnabled(undefined, true)).toBe(true)
    expect(isBrowserStandaloneAnnotateButtonEnabled({}, true)).toBe(true)
    expect(isBrowserStandaloneAnnotateButtonEnabled(undefined, false)).toBe(false)
    expect(isBrowserStandaloneAnnotateButtonEnabled({}, false)).toBe(false)
  })

  it('respects explicit boolean overrides in both shells', () => {
    expect(
      isBrowserStandaloneAnnotateButtonEnabled({ browserStandaloneAnnotateButton: false }, true)
    ).toBe(false)
    expect(
      isBrowserStandaloneAnnotateButtonEnabled({ browserStandaloneAnnotateButton: true }, true)
    ).toBe(true)
    expect(
      isBrowserStandaloneAnnotateButtonEnabled({ browserStandaloneAnnotateButton: true }, false)
    ).toBe(true)
    expect(
      isBrowserStandaloneAnnotateButtonEnabled({ browserStandaloneAnnotateButton: false }, false)
    ).toBe(false)
  })

  it('only shows standalone button on surfaces that opt into preferPageAnnotation', () => {
    expect(
      shouldShowBrowserStandaloneAnnotateButton({
        preferPageAnnotation: true,
        settings: {},
        workbenchShell: true
      })
    ).toBe(true)
    expect(
      shouldShowBrowserStandaloneAnnotateButton({
        preferPageAnnotation: false,
        settings: { browserStandaloneAnnotateButton: true },
        workbenchShell: true
      })
    ).toBe(false)
    expect(
      shouldShowBrowserStandaloneAnnotateButton({
        preferPageAnnotation: true,
        settings: { browserStandaloneAnnotateButton: false },
        workbenchShell: true
      })
    ).toBe(false)
  })
})
