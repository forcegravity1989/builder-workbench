import { useState } from 'react'

type LoginState = 'checking' | 'not-authenticated' | 'connected' | 'not-installed' | 'unavailable'

export function useLoginTerminal(state: LoginState) {
  const [attempt, setAttempt] = useState(0)
  // A global recheck must neither interrupt an active login nor replay a completed one.
  const active = state === 'not-authenticated' || state === 'checking'
  if (!active && attempt > 0) {
    setAttempt(0)
  }
  return {
    attempt,
    open: active && attempt > 0,
    start: () => setAttempt((previous) => previous + 1),
    close: () => setAttempt(0)
  }
}
