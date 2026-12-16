import { useEffect } from 'react'
import type { EmulatorPaneSession, SimulatorDeviceRow } from './emulator-pane-types'

/** The pane's own Shut down, or main's word that a CLI shutdown or kill ended the session. */
export const EMULATOR_SESSION_ENDED_EVENT = 'orca:emulator-session-ended'

type UseEmulatorPaneSessionEventsArgs = {
  worktreeId: string
  applySession: (info: EmulatorPaneSession['info'], attached?: boolean) => void
  refreshDevices: (bootedTarget?: string | null) => Promise<SimulatorDeviceRow[]>
  clearSessionAfterShutdown: (deviceTarget: string | null, deviceStopped: boolean) => void
}

export function useEmulatorPaneSessionEvents({
  worktreeId,
  applySession,
  refreshDevices,
  clearSessionAfterShutdown
}: UseEmulatorPaneSessionEventsArgs): void {
  useEffect(() => {
    const onAuto = (ev: Event): void => {
      const detail = (ev as CustomEvent).detail as {
        worktreeId?: string
        info?: EmulatorPaneSession['info']
      }
      if (detail?.worktreeId && detail.worktreeId !== worktreeId) {
        return
      }
      if (!detail?.info?.streamUrl && !detail?.info?.wsUrl) {
        return
      }
      applySession(detail.info, true)
      void refreshDevices(detail.info.deviceUdid || detail.info.device)
    }
    window.addEventListener('orca:emulator-auto-attach', onAuto)
    return () => window.removeEventListener('orca:emulator-auto-attach', onAuto)
  }, [applySession, refreshDevices, worktreeId])

  useEffect(() => {
    const onShutdown = (ev: Event): void => {
      const rawDetail: unknown = ev instanceof CustomEvent ? ev.detail : undefined
      const detail = rawDetail !== null && typeof rawDetail === 'object' ? rawDetail : {}
      const eventWorktreeId = 'worktreeId' in detail ? detail.worktreeId : undefined
      if (eventWorktreeId && eventWorktreeId !== worktreeId) {
        return
      }
      const deviceUdid = 'deviceUdid' in detail ? detail.deviceUdid : undefined
      const deviceStopped = 'deviceStopped' in detail ? detail.deviceStopped !== false : true
      clearSessionAfterShutdown(typeof deviceUdid === 'string' ? deviceUdid : null, deviceStopped)
    }
    window.addEventListener(EMULATOR_SESSION_ENDED_EVENT, onShutdown)
    return () => window.removeEventListener(EMULATOR_SESSION_ENDED_EVENT, onShutdown)
  }, [clearSessionAfterShutdown, worktreeId])
}
