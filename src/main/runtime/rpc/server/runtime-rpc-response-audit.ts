import { isRecord } from '../../../../shared/agent-status/child-work/agent-status-child-work-value-guards'
import type { RuntimeAccessAudit } from '../../../observability/runtime-access-audit'
import type { RuntimeAccessAuditResult } from '../../../../shared/remote-runtime/host-catalog/runtime-access-grants'
import type { RuntimeAccessMode } from '../../../../shared/remote-runtime/session-graph/runtime-session-contracts'
import type { RpcRequest, RpcResponse } from '../core'
import type { DeviceEntry } from './pairing/device-entry'
import {
  isExpectedTeamReadError,
  isRoutineReadRuntimeRequest
} from './runtime-rpc-team-read-policy'

export function observeRuntimeRpcAccess(
  audit: () => RuntimeAccessAudit,
  device: DeviceEntry,
  accessMode: RuntimeAccessMode,
  request: RpcRequest
): (response: RpcResponse) => void {
  const startedAt = Date.now()
  let observed = false
  return (response) => {
    if (observed) {
      return
    }
    observed = true
    let result: RuntimeAccessAuditResult
    let sourceWorkspace: string | undefined
    let errorCode: string | undefined
    let errorMessage: string | undefined
    if (response.ok) {
      result = 'allowed'
      if (request.method === 'workbench.worktreeCopy.export' && isRecord(response.result)) {
        const details = response.result
        if (typeof details.sourceWorkspace === 'string') {
          sourceWorkspace = details.sourceWorkspace.slice(0, 160)
        }
        if (typeof details.failure === 'string') {
          result = 'error'
          errorMessage = details.failure.slice(0, 200)
        }
      }
    } else {
      errorCode = response.error.code
      if (errorCode === 'forbidden' || errorCode === 'unauthorized') {
        result = 'denied'
      } else {
        result = 'error'
        errorMessage = response.error.message?.slice(0, 200)
      }
    }
    if (
      (result === 'allowed' && isRoutineReadRuntimeRequest(request.method, request.params)) ||
      isExpectedTeamReadError(request.method, errorMessage)
    ) {
      return
    }
    audit().record({
      at: Date.now(),
      deviceId: device.deviceId,
      deviceName: device.name,
      accessMode,
      ...(device.teamBinding
        ? { teamGroupId: device.teamBinding.teamGroupId, memberId: device.teamBinding.memberId }
        : undefined),
      method: request.method,
      result,
      requestId: request.id,
      durationMs: Date.now() - startedAt,
      ...(sourceWorkspace ? { sourceWorkspace } : {}),
      ...(errorCode ? { errorCode } : {}),
      ...(errorMessage ? { errorMessage } : {})
    })
  }
}
