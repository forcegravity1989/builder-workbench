import type {
  RuntimeRpcFailure,
  RuntimeRpcResponse
} from '../../../../../shared/remote-runtime/rpc/runtime-rpc-envelope'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { FILE_WRITE_REFUSED_CODE } from '../../../../../shared/file-write/file-write-disk-precondition'
import { translate } from '@/i18n/i18n'

const TEAM_READ_DENIAL_PREFIX = '这台主机只授予了只读访问'

function isTeamReadDenialResponse({ error }: RuntimeRpcFailure): boolean {
  return error.code === 'forbidden' && error.message.startsWith(TEAM_READ_DENIAL_PREFIX)
}

function runtimeRpcErrorMessage(response: RuntimeRpcFailure): string {
  const { message } = response.error
  if (!isTeamReadDenialResponse(response)) {
    return message
  }
  if (message.startsWith(`${TEAM_READ_DENIAL_PREFIX}：可以查看`)) {
    return translate(
      'workbench.readOnlyHost.actionRefused',
      'Action failed. This host is read-only.'
    )
  }
  const accessInstructions = message.indexOf('。请让主机持有人')
  return accessInstructions === -1 ? message : message.slice(0, accessInstructions + 1)
}

// Why: the CLI reads the same flattened tokens, so the matcher lives in shared and both clients use one copy.

/** A local identity guard rejected the request before dispatch, not a lost reply. */
export class RuntimeConnectionChangedBeforeSendError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'RuntimeConnectionChangedBeforeSendError'
  }
}

export class RuntimeRpcCallError extends Error {
  readonly code: string
  readonly response: RuntimeRpcFailure
  /** The runtime that refused, when the caller knows it: its words call it "this computer". */
  readonly target?: RuntimeClientTarget

  constructor(response: RuntimeRpcFailure, target?: RuntimeClientTarget) {
    super(runtimeRpcErrorMessage(response))
    this.name = 'RuntimeRpcCallError'
    this.code = response.error.code
    this.response = response
    this.target = target
  }
}

export function unwrapRuntimeRpcResult<TResult>(response: RuntimeRpcResponse<TResult>): TResult {
  if (response.ok === false) {
    throw new RuntimeRpcCallError(response)
  }
  return response.result
}

/** Older hosts send these refusals as runtime_error, which stays an unknown outcome. */
export function isRuntimeFileWriteRefusal(error: unknown): error is RuntimeRpcCallError {
  return error instanceof RuntimeRpcCallError && error.code === FILE_WRITE_REFUSED_CODE
}

export function readTeamReadDenialMessage(error: unknown): string | null {
  return error instanceof RuntimeRpcCallError && isTeamReadDenialResponse(error.response)
    ? error.message
    : null
}

// Mobile tokens refuse nonallowlisted methods as forbidden; surface one scope banner instead of empty/retrying UI.
export function isRuntimeScopeForbiddenError(error: unknown): boolean {
  return (
    error instanceof RuntimeRpcCallError &&
    error.code === 'forbidden' &&
    !isTeamReadDenialResponse(error.response)
  )
}
