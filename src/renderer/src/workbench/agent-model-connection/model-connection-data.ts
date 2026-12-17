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

export function useModelConnectionOverview() {
  const [data, setData] = useState<ModelConnectionOverview | null>(null)
  const [phase, setPhase] = useState<'loading' | 'ready' | 'unknown'>('loading')
  const latest = useRef({ generation: 0 })
  const refresh = useCallback(async () => {
    const request = ++latest.current.generation
    setPhase('loading')
    const result = await modelConnectionCall((api) => api.list())
    if (request === latest.current.generation) {
      if (result.ok) {
        setData(result.value)
      }
      setPhase(result.ok ? 'ready' : 'unknown')
    }
    return result
  }, [])
  useEffect(() => {
    const requestState = latest.current
    const read = (event: Event): void => {
      if (event instanceof CustomEvent && event.detail !== refresh) {
        void refresh()
      }
    }
    overviewChanges.addEventListener('change', read)
    void refresh()
    return () => {
      requestState.generation++
      overviewChanges.removeEventListener('change', read)
    }
  }, [refresh])
  return { data, phase, refresh }
}
