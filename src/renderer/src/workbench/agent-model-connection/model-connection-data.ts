import { useCallback, useEffect, useRef, useState } from 'react'
import type {
  ModelConnectionApi,
  ModelConnectionOverview,
  ModelConnectionResult
} from '../../../../shared/workbench/agent-model-connection'

export async function modelConnectionCall<T>(
  run: (api: ModelConnectionApi) => Promise<ModelConnectionResult<T>>
): Promise<ModelConnectionResult<T>> {
  try {
    const api = window.api?.agentModelConnection
    return api ? await run(api) : { ok: false, code: 'unavailable' }
  } catch {
    return { ok: false, code: 'unknown' }
  }
}

const overviewChanges = new EventTarget()

type RefreshOverview = () => Promise<ModelConnectionResult<ModelConnectionOverview>>

export function listenForModelConnectionRefresh(refresh: () => void): () => void {
  overviewChanges.addEventListener('refresh', refresh)
  return () => overviewChanges.removeEventListener('refresh', refresh)
}

export function notifyModelConnectionRefresh(): void {
  overviewChanges.dispatchEvent(new Event('refresh'))
}

export function notifyModelConnectionChange(skip?: RefreshOverview): void {
  overviewChanges.dispatchEvent(new CustomEvent('change', { detail: skip }))
}

let providerOverview: ModelConnectionOverview | null = null
let observingProviderKeys = false

export function useModelConnectionOverview(scope?: 'providers') {
  const remembered = scope === 'providers' ? providerOverview : null
  const [data, setData] = useState<ModelConnectionOverview | null>(remembered)
  const [phase, setPhase] = useState<'loading' | 'ready' | 'unknown'>(
    remembered ? 'ready' : 'loading'
  )
  const latest = useRef({ generation: 0 })
  const load = useCallback(
    async (quiet = false, refreshLocalFile = false) => {
      const request = ++latest.current.generation
      if (!quiet) {
        setPhase('loading')
      }
      const result = await modelConnectionCall((api) =>
        api.list(scope === 'providers' && refreshLocalFile ? 'refresh-providers' : scope)
      )
      if (request === latest.current.generation) {
        if (scope === 'providers') {
          providerOverview = result.ok ? result.value : null
        }
        if (result.ok) {
          setData(result.value)
        }
        setPhase(result.ok ? 'ready' : 'unknown')
      }
      return result
    },
    [scope]
  )
  const refresh = useCallback(() => load(false, true), [load])
  useEffect(() => {
    const requestState = latest.current
    const read = (event: Event): void => {
      if (event instanceof CustomEvent && event.detail !== refresh) {
        void refresh()
      }
    }
    const api = window.api?.agentModelConnection
    if (scope === 'providers' && !observingProviderKeys && api) {
      observingProviderKeys = true
      api.onProviderKeysChanged(() => {
        providerOverview = null
      })
    }
    const unsubscribe =
      scope === 'providers' ? api?.onProviderKeysChanged(() => void load(true)) : undefined
    overviewChanges.addEventListener('change', read)
    void load(true)
    return () => {
      requestState.generation++
      unsubscribe?.()
      overviewChanges.removeEventListener('change', read)
    }
  }, [load, refresh, scope])
  return { data, phase, refresh, refreshQuietly: () => load(true) }
}
