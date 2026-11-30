import {
  createContext,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode
} from 'react'
import type { PreflightStatus } from '../../../../../preload/api/preflight/preflight-api'

type DesktopPreflight = {
  status: PreflightStatus | null
  unavailable: boolean
  refresh: () => Promise<void>
}

export const DesktopIntegrationPreflightContext = createContext<DesktopPreflight | null>(null)

export function DesktopIntegrationPreflightProvider({
  children
}: {
  children: ReactNode
}): React.JSX.Element {
  const [status, setStatus] = useState<PreflightStatus | null>(null)
  const [unavailable, setUnavailable] = useState(false)
  const requestId = useRef(0)
  const refresh = useCallback(async (): Promise<void> => {
    const id = ++requestId.current
    try {
      // The workspace preflight store can contain another host's credentials.
      const nextStatus = await window.api.preflight.check({ force: true })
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
  }, [])

  useEffect(() => {
    void refresh()
    return () => {
      requestId.current += 1
    }
  }, [refresh])

  const value = useMemo(() => ({ status, unavailable, refresh }), [status, unavailable, refresh])
  return (
    <DesktopIntegrationPreflightContext.Provider value={value}>
      {children}
    </DesktopIntegrationPreflightContext.Provider>
  )
}
