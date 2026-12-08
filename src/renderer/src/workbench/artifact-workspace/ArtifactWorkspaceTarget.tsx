import { useEffect } from 'react'
import { activateStructuredAgentSessionById } from '@/lib/agent-session/structured-agent-session-tab-activation'
import { activateWebRuntimeSessionWorktree } from '@/runtime/web-session-tabs-sync/actions/web-runtime-worktree-activation'
import { selectWebRuntimeSessionWorktree } from '@/runtime/web-session-tabs-sync/workspace-selection/web-runtime-session-workspace-selection'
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
    let cancelled = false
    let opened = false
    const report = (status: string): void => {
      window.parent.postMessage(status, window.location.origin)
    }
    const stop = window.api.runtimeEnvironments.onStatusChanged((snapshot) => {
      if (snapshot.environmentId !== environmentId) {
        return
      }
      if (snapshot.blockedReason === 'access-revoked') {
        report('monica-workspace-revoked')
      } else if (snapshot.transport === 'disconnected' || snapshot.verification === 'unavailable') {
        report('monica-workspace-unreachable')
      } else if (opened && snapshot.transport === 'ready' && snapshot.verification === 'verified') {
        report('monica-workspace-ready')
      }
    })

    void activateWebRuntimeSessionWorktree({ worktreeId, environmentId }).then((connected) => {
      if (cancelled) {
        return
      }
      if (!connected) {
        report('monica-workspace-unreachable')
        return
      }
      selectWebRuntimeSessionWorktree(worktreeId, environmentId)
      const sessionId = params.get('artifactSession')
      if (sessionId) {
        activateStructuredAgentSessionById({ worktreeId, sessionId })
      }
      opened = true
      report('monica-workspace-ready')
    })
    return () => {
      cancelled = true
      stop()
    }
  }, [environmentId])

  return null
}
