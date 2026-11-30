import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode
} from 'react'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { useSettingsHostLabel } from '../../settings/host-scope/use-host-setting'
import { useTranslate } from '@/i18n/use-translate'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type { PreflightStatus } from '../../../../../preload/api/preflight/preflight-api'

// Why (BW #836 rework): the integrations page shows the CLI auth state of the
// host picked in Settings, never a mix of hosts. Local scope checks this
// desktop; an environment scope asks that server's own runtime, so a check
// that cannot run there stays unavailable instead of falling back to local.
type IntegrationsHostPreflight = {
  status: PreflightStatus | null
  unavailable: boolean
  target: RuntimeClientTarget
  refresh: () => Promise<void>
}

export const IntegrationsHostPreflightContext = createContext<IntegrationsHostPreflight | null>(
  null
)

export function IntegrationsHostPreflightProvider({
  target,
  children
}: {
  target: RuntimeClientTarget
  children: ReactNode
}): React.JSX.Element {
  const [status, setStatus] = useState<PreflightStatus | null>(null)
  const [unavailable, setUnavailable] = useState(false)
  const requestId = useRef(0)
  const environmentId = target.kind === 'environment' ? target.environmentId : null
  const refresh = useCallback(async (): Promise<void> => {
    const id = ++requestId.current
    try {
      const nextStatus = environmentId
        ? await callRuntimeRpc<PreflightStatus>(
            { kind: 'environment', environmentId },
            'preflight.check',
            { force: true }
          )
        : await window.api.preflight.check({ force: true })
      if (id === requestId.current) {
        setStatus(nextStatus)
        setUnavailable(false)
      }
    } catch {
      if (id === requestId.current) {
        setStatus(null)
        setUnavailable(true)
      }
    }
  }, [environmentId])

  useEffect(() => {
    void refresh()
    return () => {
      requestId.current += 1
    }
  }, [refresh])

  const value = useMemo(
    () => ({ status, unavailable, target, refresh }),
    [status, unavailable, target, refresh]
  )
  return (
    <IntegrationsHostPreflightContext.Provider value={value}>
      {children}
    </IntegrationsHostPreflightContext.Provider>
  )
}

/** Names the selected server when its own runtime cannot answer the check. */
export function IntegrationsHostPreflightUnavailableNotice(): React.JSX.Element | null {
  const t = useTranslate()
  const preflight = useContext(IntegrationsHostPreflightContext)
  const target: RuntimeClientTarget = preflight?.target ?? { kind: 'local' }
  const host = useSettingsHostLabel(target)
  if (!preflight?.unavailable || target.kind !== 'environment') {
    return null
  }
  return (
    <p className="text-xs text-muted-foreground">
      {t(
        'auto.components.settings.IntegrationsPane.hostPreflightUnavailable',
        "Couldn't read integration status from {{host}}. Make sure the server is connected, then re-check.",
        { host }
      )}
    </p>
  )
}
