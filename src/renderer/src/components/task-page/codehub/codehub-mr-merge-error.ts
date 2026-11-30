import { translate } from '@/i18n/i18n'
import { readIpcErrorDetail } from '@/runtime/errors/ipc-error'

// CodeHub refuses the merge (HTTP 409) until the merge request carries E2E tickets that pass
// its merge gate; CH.00405181 is that refusal. Turn it into an actionable message instead of
// leaking the raw, IPC-wrapped server text into the toast.
const CODEHUB_E2E_GATE_CODE = /CH\.00405181/
const CODEHUB_E2E_GATE_TEXT =
  /E2E\s+tickets?\s+status\s+(?:is|are)\s+not\s+satisfied|recheck\s+or\s+recorrelate\s+your\s+E2E\s+tickets/i

function rawMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message
  }
  if (typeof error === 'string') {
    return error
  }
  return error == null ? '' : String(error)
}

/** Whether a (wrapped or bare) CodeHub merge error is the E2E-ticket gate refusal. */
export function isCodeHubE2eMergeBlock(message: string): boolean {
  return CODEHUB_E2E_GATE_CODE.test(message) || CODEHUB_E2E_GATE_TEXT.test(message)
}

/**
 * Drop Electron's `Error invoking remote method '<channel>': Error:` wrapper that a local IPC
 * failure adds on the way to the renderer. Runtime-RPC errors arrive bare and pass through.
 */
export function stripCodeHubIpcNoise(error: unknown): string {
  // For an Error, an undefined detail means the message was nothing but the IPC wrapper
  // (`Error invoking remote method '<channel>': Error:`); drop it rather than echo it back.
  if (error instanceof Error) {
    return readIpcErrorDetail(error)?.trim() ?? ''
  }
  return rawMessage(error).trim()
}

/** User-facing merge error: an actionable hint for the E2E gate, the cleaned server detail otherwise. */
export function formatCodeHubMergeError(error: unknown): string {
  const stripped = stripCodeHubIpcNoise(error)
  if (isCodeHubE2eMergeBlock(rawMessage(error)) || isCodeHubE2eMergeBlock(stripped)) {
    return translate(
      'auto.components.TaskPage.codehubMergeBlockedByE2E',
      "Merge blocked: this merge request's E2E tickets don't satisfy CodeHub's merge gate. Correlate valid E2E tickets on the MR, then retry. (CH.00405181)"
    )
  }
  return (
    stripped || translate('auto.components.TaskPage.codehubMergeFailed', 'Merge request failed')
  )
}
