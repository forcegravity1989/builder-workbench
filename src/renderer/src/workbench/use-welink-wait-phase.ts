import { useCallback, useEffect, useRef, useState } from 'react'
import {
  resolveWelinkWaitState,
  WELINK_SLOW_THRESHOLD_MS,
  WELINK_VERY_SLOW_THRESHOLD_MS,
  type WelinkOperation,
  type WelinkWaitState
} from '../../../shared/team-settings-loading'

/**
 * Tracks elapsed wait time for an active WeLink request and produces phased
 * attribution copy without unnecessary per-frame renders.
 */
export function useWelinkWaitPhase(
  active: boolean,
  operation: WelinkOperation
): WelinkWaitState | null {
  const [elapsedMs, setElapsedMs] = useState(0)

  useEffect(() => {
    if (!active) {
      setElapsedMs(0)
      return
    }
    const startedAt = Date.now()
    setElapsedMs(0)

    let tickTimer: number | undefined
    const scheduleTick = (): void => {
      tickTimer = window.setTimeout(() => {
        setElapsedMs(Date.now() - startedAt)
        scheduleTick()
      }, 1_000)
    }
    const slowTimer = window.setTimeout(() => {
      setElapsedMs(Date.now() - startedAt)
    }, WELINK_SLOW_THRESHOLD_MS)
    const verySlowTimer = window.setTimeout(() => {
      setElapsedMs(Date.now() - startedAt)
      scheduleTick()
    }, WELINK_VERY_SLOW_THRESHOLD_MS)

    return () => {
      window.clearTimeout(slowTimer)
      window.clearTimeout(verySlowTimer)
      if (tickTimer !== undefined) {
        window.clearTimeout(tickTimer)
      }
    }
  }, [active, operation])

  if (!active) {
    return null
  }
  return resolveWelinkWaitState(operation, elapsedMs)
}

/** Auto-clearing transient notice for brief sync/save micro-feedback. */
export function useTimedNotice<T>(initial: T): {
  value: T
  flash: (next: T, durationMs: number) => void
  clear: () => void
} {
  const [value, setValue] = useState<T>(initial)
  const timerRef = useRef<number | null>(null)
  const initialRef = useRef(initial)
  initialRef.current = initial

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current)
      }
    }
  }, [])

  const clear = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current)
      timerRef.current = null
    }
    setValue(initialRef.current)
  }, [])

  const flash = useCallback((next: T, durationMs: number) => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current)
    }
    setValue(next)
    timerRef.current = window.setTimeout(() => {
      setValue(initialRef.current)
      timerRef.current = null
    }, durationMs)
  }, [])

  return { value, flash, clear }
}
