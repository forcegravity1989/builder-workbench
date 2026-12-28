import type { GlobalSettings } from '../../../../shared/settings/global-settings-types'
import { isWorkbenchShell } from '../is-workbench-shell'

export type BrowserStandaloneAnnotateSettings = Pick<
  GlobalSettings,
  'browserStandaloneAnnotateButton'
>

/** Monica defaults to showing the standalone annotate button; vanilla Orca defaults to off. */
export function isBrowserStandaloneAnnotateButtonEnabled(
  settings: BrowserStandaloneAnnotateSettings | null | undefined,
  workbenchShell = isWorkbenchShell()
): boolean {
  if (workbenchShell) {
    return settings?.browserStandaloneAnnotateButton !== false
  }
  return settings?.browserStandaloneAnnotateButton === true
}

export function shouldShowBrowserStandaloneAnnotateButton({
  preferPageAnnotation,
  settings,
  workbenchShell = isWorkbenchShell()
}: {
  preferPageAnnotation: boolean
  settings: BrowserStandaloneAnnotateSettings | null | undefined
  workbenchShell?: boolean
}): boolean {
  return preferPageAnnotation && isBrowserStandaloneAnnotateButtonEnabled(settings, workbenchShell)
}
