// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DesktopIntegrationPreflightProvider } from '@/components/integrations/source-control/desktop-integration-preflight'
import { usePreflightCardStatuses } from '@/components/integrations/source-control/source-control-preflight-card-status'
import { useAppStore } from '@/store'
import { useIntegrationProviderStatusRefresh } from './use-integration-provider-status-refresh'

describe('integration provider status', () => {
  beforeEach(() => {
    useAppStore.setState({
      preflightStatus: null,
      preflightStatusContextKey: null,
      checkLinearConnection: async () => {},
      checkJiraConnection: async () => {}
    })
  })

  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  it('切到其他主机后，集成卡片仍按本机状态显示，复查也只询问本机', async () => {
    const connected = { installed: true, authenticated: true }
    const missing = { installed: false, authenticated: false }
    const desktop = { gh: connected, codehub: missing, welink: connected, cloudbuild: missing }
    const check = vi
      .fn()
      .mockResolvedValueOnce(desktop)
      .mockResolvedValueOnce({ ...desktop, codehub: connected })
    vi.stubGlobal('api', { preflight: { check } })
    const old = useAppStore.getState().preflightStatusHost
    try {
      const view = renderHook(() => usePreflightCardStatuses('codehub'), {
        wrapper: DesktopIntegrationPreflightProvider
      })
      await act(async () => {})
      act(() =>
        useAppStore.setState({
          preflightStatusHost: {
            target: { kind: 'environment', environmentId: 'peer' },
            followsWorkspace: true
          }
        })
      )
      const local = { target: { kind: 'local' }, followsWorkspace: false }
      expect(view.result.current.host).toEqual(local)
      expect(view.result.current.statuses).toMatchObject({
        ghStatus: 'connected',
        codehubStatus: 'not-installed',
        welinkStatus: 'connected',
        cloudbuildStatus: 'not-installed'
      })
      await act(async () => {
        view.result.current.refresh()
      })
      expect(check.mock.calls).toEqual([[{ force: true }], [{ force: true }]])
      expect(view.result.current.host).toEqual(local)
      expect(view.result.current.statuses.codehubStatus).toBe('connected')
      view.unmount()
    } finally {
      act(() => useAppStore.setState({ preflightStatusHost: old }))
    }
  })

  it('re-asks the host on reopen, so a later gh sign-in replaces the stored verdict', async () => {
    let signedIn = false
    // The host owns caching; this stands for its answer once its short retry window has passed.
    const check = async () => ({
      git: { installed: true },
      gh: { installed: true, authenticated: signedIn }
    })
    vi.stubGlobal('api', { preflight: { check } })
    const open = async () => {
      const view = renderHook(() => useIntegrationProviderStatusRefresh())
      await act(async () => {})
      return view
    }

    const first = await open()
    expect(useAppStore.getState().preflightStatus?.gh.authenticated).toBe(false)
    first.unmount()

    signedIn = true
    await open()

    expect(useAppStore.getState().preflightStatus?.gh.authenticated).toBe(true)
  })

  it('does not re-ask on reopen once gh is signed in and glab is absent', async () => {
    const check = vi.fn(async () => ({
      git: { installed: true },
      gh: { installed: true, authenticated: true },
      glab: { installed: false, authenticated: false }
    }))
    vi.stubGlobal('api', { preflight: { check } })

    renderHook(() => useIntegrationProviderStatusRefresh()).unmount()
    await act(async () => {})
    renderHook(() => useIntegrationProviderStatusRefresh())
    await act(async () => {})

    expect(check).toHaveBeenCalledTimes(1)
  })
})
