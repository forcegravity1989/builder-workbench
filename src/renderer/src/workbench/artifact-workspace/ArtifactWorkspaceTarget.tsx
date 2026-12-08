import { useEffect } from 'react'
import {
  openExistingStructuredSession,
  type StructuredSessionOpenOutcome
} from '@/lib/agent-session/open/open-existing-structured-session'
import { activateWebRuntimeSessionWorktree } from '@/runtime/web-session-tabs-sync/actions/web-runtime-worktree-activation'
import { selectWebRuntimeSessionWorktree } from '@/runtime/web-session-tabs-sync/workspace-selection/web-runtime-session-workspace-selection'
import { runtimeTargetForOwnerEnvironment } from '@/runtime/rpc/targets/runtime-client-target'
import { getPairedWebClientEnvironmentId } from '@/app-shell/platform/paired-web-client-host'
import { useAppStore } from '@/store'

export function ArtifactWorkspaceTarget(): null {
  const environmentId = useAppStore(getPairedWebClientEnvironmentId)

  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const worktreeId = params.get('artifactWorktree')
    if (!environmentId || !worktreeId) {
      return
    }
    const controller = new AbortController()
    let ready: string | undefined
    const report = (status: string): void => {
      window.parent.postMessage(status, window.location.origin)
    }
    const stop = window.api.runtimeEnvironments.onStatusChanged((snapshot) => {
      if (snapshot.environmentId !== environmentId) {
        return
      }
      if (snapshot.blockedReason === 'access-revoked') {
        controller.abort()
        report('monica-workspace-revoked')
      } else if (snapshot.transport === 'disconnected' || snapshot.verification === 'unavailable') {
        report('monica-workspace-unreachable')
      } else if (ready && snapshot.transport === 'ready' && snapshot.verification === 'verified') {
        report(ready)
      }
    })

    void activateWebRuntimeSessionWorktree({ worktreeId, environmentId }).then(
      async (connected) => {
        if (controller.signal.aborted) {
          return
        }
        if (!connected) {
          report('monica-workspace-unreachable')
          return
        }
        selectWebRuntimeSessionWorktree(worktreeId, environmentId)
        const sessionId = params.get('artifactSession')
        let outcome: StructuredSessionOpenOutcome = 'activated'
        if (sessionId) {
          outcome = await openExistingStructuredSession(
            { workspaceId: worktreeId, sessionId },
            {
              target: runtimeTargetForOwnerEnvironment(environmentId),
              pairedViewerSignal: controller.signal
            }
          ).catch(() => 'unavailable' as const)
        }
        if (controller.signal.aborted) {
          return
        }
        ready =
          outcome === 'activated'
            ? 'monica-workspace-ready'
            : outcome === 'gone'
              ? 'monica-workspace-session-gone'
              : 'monica-workspace-session-unavailable'
        report(ready)
      }
    )
    return () => {
      controller.abort()
      stop()
    }
  }, [environmentId])

  return null
}
