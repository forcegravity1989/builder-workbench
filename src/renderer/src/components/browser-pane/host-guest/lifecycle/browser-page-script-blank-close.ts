export type ScriptBlankNavigationCloseInput = {
  targetUrl: string | null | undefined
  isMainFrame?: boolean
  previousCommittedUrl: string | null | undefined
  hasSettledHttpDocument: boolean
  isDocLocation: boolean
  isAttachPending: boolean
  isGuestRecoveryPending: boolean
  hasActiveLoadFailure: boolean
  isHostInitiatedBlankNavigation: boolean
}

export function isHttpOrHttpsUrl(url: string | null | undefined): boolean {
  if (!url) {
    return false
  }
  try {
    const protocol = new URL(url.trim()).protocol
    return protocol === 'http:' || protocol === 'https:'
  } catch {
    return false
  }
}

export function isScriptBlankNavigationUrl(url: string | null | undefined): boolean {
  if (!url) {
    return false
  }
  const normalized = url.trim().toLowerCase()
  return (
    normalized === 'about:blank' ||
    normalized.startsWith('about:blank?') ||
    normalized.startsWith('about:blank#')
  )
}

export function shouldAutoCloseOnScriptBlankNavigation(
  input: ScriptBlankNavigationCloseInput
): boolean {
  if (input.isMainFrame === false) {
    return false
  }
  if (!isScriptBlankNavigationUrl(input.targetUrl)) {
    return false
  }
  if (!input.hasSettledHttpDocument || !isHttpOrHttpsUrl(input.previousCommittedUrl)) {
    return false
  }
  if (
    input.isDocLocation ||
    input.isAttachPending ||
    input.isGuestRecoveryPending ||
    input.hasActiveLoadFailure ||
    input.isHostInitiatedBlankNavigation
  ) {
    return false
  }
  return true
}
