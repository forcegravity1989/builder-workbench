import { useLayoutEffect, useRef, useState } from 'react'
import type {
  ModelConnectionResult,
  ProviderProbe,
  ProviderProbeResult
} from '../../../../shared/workbench/agent-model-connection'
import { modelConnectionCall } from './model-connection-data'

export type ModelTestRequest = ProviderProbe & { model: string }
type ModelTestProgress = {
  singleModel?: string
  targets: ReadonlySet<string>
  completed: number
  total: number
}

function release(id: string | undefined): void {
  if (id) {
    void modelConnectionCall((api) => api.stopProviderTest(id))
  }
}

export function useProviderModelTests() {
  const active = useRef<{ id?: string } | null>(null)
  const [progress, setProgress] = useState<ModelTestProgress | null>(null)

  useLayoutEffect(
    () => () => {
      const run = active.current
      active.current = null
      release(run?.id)
    },
    []
  )

  function stop(): void {
    const run = active.current
    active.current = null
    setProgress(null)
    release(run?.id)
  }

  async function start(
    requests: ModelTestRequest[],
    singleModel: string | undefined,
    onResult: (input: ModelTestRequest, result: ModelConnectionResult<ProviderProbeResult>) => void,
    onStartFailure: () => void
  ): Promise<void> {
    if (active.current || !requests.length) {
      return
    }
    const run: { id?: string } = {}
    active.current = run
    setProgress({
      singleModel,
      targets: new Set(requests.map(({ model }) => model)),
      completed: 0,
      total: requests.length
    })
    try {
      const started = await modelConnectionCall((api) => api.startProviderTest())
      if (active.current !== run) {
        release(started.ok ? started.value : undefined)
        return
      }
      if (!started.ok) {
        onStartFailure()
        return
      }
      run.id = started.value
      for (let index = 0; index < requests.length && active.current === run; index += 4) {
        await Promise.all(
          requests.slice(index, index + 4).map(async (input) => {
            const result = await modelConnectionCall((api) =>
              api.probe({ ...input, testRunId: run.id })
            )
            if (active.current !== run) {
              return
            }
            if (result.ok && result.value.kind === 'cancelled') {
              stop()
              return
            }
            onResult(input, result)
            setProgress((current) => current && { ...current, completed: current.completed + 1 })
          })
        )
      }
    } finally {
      if (active.current === run) {
        stop()
      }
    }
  }

  return { progress, start, stop, isRunning: () => active.current !== null }
}
