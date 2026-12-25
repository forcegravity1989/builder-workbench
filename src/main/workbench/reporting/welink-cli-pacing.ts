// In-flight serialized token-bucket pacing + global 429 circuit breaker for WeLink open-API CLI calls.
//
// Empirical gateway findings:
//   * Concurrent overlapping `welink-cli` calls sharing one `userToken` collide on the local WS
//     caller check / gateway token bucket and trigger HTTP 429 on `im query-group-member`.
//   * Non-overlapping sequential bursts of up to 3 commands inside a 5.5s rolling window pass with
//     zero post-completion idle sleep (`im query-group-member` ~430ms -> `onebox file-info` ~620ms),
//     whereas fixed 1.4s inter-claim sleeps previously added ~1–2s of dead air to every refresh.
//   * A 4th+ command inside the 5.5s rolling window enforces `CLI_MIN_GAP_MS` and `CLI_WINDOW_BUDGET`.
//
// Scope — NOT behind this budget:
//   * Local `credentials.json` reads and `auth status` fallback (no WeLink gateway call).
//   * OneBox HTTP group-space client (`onebox.huawei.com`, separate host & W3 SSO credentials).

const CLI_WINDOW_MS = 5_500
const CLI_WINDOW_BUDGET = 4
const CLI_MIN_GAP_MS = 1_400
const CLI_BURST_FREE_SLOTS = 3
const CLI_MAX_IN_FLIGHT_HOLD_MS = 2_500
const RATE_LIMIT_BASE_COOLDOWN_MS = 6_000
const RATE_LIMIT_MAX_COOLDOWN_MS = 12_000
const RATE_LIMIT_JITTER_MS = 1_000

export type RetryDeadline = { at: number; error: unknown }

export type PacedWelinkTaskOptions = {
  deadline?: RetryDeadline
  signal?: AbortSignal
}

const windowStarts: number[] = []
let windowMs = CLI_WINDOW_MS
let minGapMs = CLI_MIN_GAP_MS
let burstFreeSlots = CLI_BURST_FREE_SLOTS
let inFlightCapMs = CLI_MAX_IN_FLIGHT_HOLD_MS
let lastClaimAt = -Infinity
let activeInFlight: Promise<void> | null = null
let cooldownBaseMs = RATE_LIMIT_BASE_COOLDOWN_MS
let cooldownJitterMs = RATE_LIMIT_JITTER_MS
let consecutiveRateLimits = 0
let cooldownUntil = 0
let claimTail: Promise<void> = Promise.resolve()

function createAbortError(): Error {
  const error = new Error('WeLink CLI request was aborted.')
  error.name = 'AbortError'
  return error
}

export function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError'
}

export function sleepAbortable(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(createAbortError())
  }
  if (ms <= 0) {
    return Promise.resolve()
  }
  return new Promise((resolve, reject) => {
    const onAbort = (): void => {
      clearTimeout(timer)
      reject(createAbortError())
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

function ignore(): void {
  // The FIFO tail must never reject, or every subsequent caller would stall with it.
}

/** Record a 429 rate-limit response and open/extend the global shared cooldown window. */
export function notifyWelinkRateLimit(retryAfterMs?: number): number {
  const now = Date.now()
  consecutiveRateLimits += 1
  if (cooldownBaseMs <= 0 && !retryAfterMs) {
    return 0
  }
  const expBackoff = Math.min(
    cooldownBaseMs * 2 ** Math.min(consecutiveRateLimits - 1, 3),
    RATE_LIMIT_MAX_COOLDOWN_MS
  )
  const jitter = cooldownJitterMs > 0 ? Math.floor(Math.random() * cooldownJitterMs) : 0
  const waitMs = Math.max(retryAfterMs ?? 0, expBackoff + jitter)
  cooldownUntil = Math.max(cooldownUntil, now + waitMs)
  return cooldownUntil - now
}

/** Reset consecutive 429 escalation after any gateway call succeeds. */
export function notifyWelinkSuccess(): void {
  consecutiveRateLimits = 0
}

export function getWelinkCooldownRemainingMs(now: number = Date.now()): number {
  return Math.max(0, cooldownUntil - now)
}

export function isWelinkRateLimitCooldownActive(now: number = Date.now()): boolean {
  return getWelinkCooldownRemainingMs(now) > 0
}

async function waitForActiveInFlight(
  deadline?: RetryDeadline,
  signal?: AbortSignal
): Promise<void> {
  while (activeInFlight) {
    if (signal?.aborted) {
      throw createAbortError()
    }
    const now = Date.now()
    if (deadline && now >= deadline.at) {
      throw deadline.error
    }
    const current = activeInFlight
    const racers: Promise<void>[] = [current]
    let timer: ReturnType<typeof setTimeout> | undefined
    let onAbort: (() => void) | undefined
    if (deadline) {
      racers.push(
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => reject(deadline.error), Math.max(0, deadline.at - now))
        })
      )
    }
    if (signal) {
      racers.push(
        new Promise<never>((_resolve, reject) => {
          onAbort = () => reject(createAbortError())
          signal.addEventListener('abort', onAbort, { once: true })
        })
      )
    }
    try {
      await Promise.race(racers)
    } finally {
      if (timer !== undefined) {
        clearTimeout(timer)
      }
      if (signal && onAbort) {
        signal.removeEventListener('abort', onAbort)
      }
    }
  }
}

function beginInFlightHold(): () => void {
  if (inFlightCapMs <= 0) {
    return ignore
  }
  let settled = false
  let releaseRef!: () => void
  let capTimer: ReturnType<typeof setTimeout> | undefined
  const hold = new Promise<void>((resolve) => {
    releaseRef = () => {
      if (settled) {
        return
      }
      settled = true
      if (capTimer !== undefined) {
        clearTimeout(capTimer)
        capTimer = undefined
      }
      if (activeInFlight === hold) {
        activeInFlight = null
      }
      resolve()
    }
  })
  activeInFlight = hold
  capTimer = setTimeout(releaseRef, inFlightCapMs)
  return releaseRef
}

async function claimWindowSlot(
  deadline?: RetryDeadline,
  signal?: AbortSignal
): Promise<() => void> {
  for (;;) {
    if (activeInFlight) {
      await waitForActiveInFlight(deadline, signal)
    }
    if (signal?.aborted) {
      throw createAbortError()
    }
    const now = Date.now()
    if (deadline && now >= deadline.at) {
      throw deadline.error
    }
    while (windowStarts.length > 0 && now - windowStarts[0] >= windowMs) {
      windowStarts.shift()
    }

    const cooldownWait = cooldownUntil > now ? cooldownUntil - now : 0
    const needsInterClaimGap = windowStarts.length >= burstFreeSlots
    const gapWait =
      needsInterClaimGap && minGapMs > 0 && lastClaimAt !== -Infinity
        ? Math.max(0, lastClaimAt + minGapMs - now)
        : 0
    const windowWait =
      windowMs > 0 && windowStarts.length >= CLI_WINDOW_BUDGET
        ? Math.max(1, windowMs - (now - windowStarts[0]) + 1)
        : 0

    const waitMs = Math.max(cooldownWait, gapWait, windowWait)
    if (waitMs <= 0) {
      if (windowMs > 0) {
        windowStarts.push(now)
      }
      lastClaimAt = now
      return beginInFlightHold()
    }
    const boundedWait = deadline ? Math.min(waitMs, Math.max(1, deadline.at - now)) : waitMs
    await sleepAbortable(boundedWait, signal)
  }
}

function normalizeOptions(
  options?: RetryDeadline | PacedWelinkTaskOptions
): PacedWelinkTaskOptions {
  if (!options) {
    return {}
  }
  if ('at' in options && 'error' in options) {
    return { deadline: options }
  }
  return options
}

/**
 * Claim a paced slot (in-flight completion serialization + rolling window + global 429 cooldown),
 * then run the CLI task. Aborted callers exit immediately without consuming a slot.
 */
export function runPacedWelinkTask<T>(
  task: () => Promise<T>,
  options?: RetryDeadline | PacedWelinkTaskOptions
): Promise<T> {
  const { deadline, signal } = normalizeOptions(options)
  if (signal?.aborted) {
    return Promise.reject(createAbortError())
  }
  const slot = claimTail.then(() => claimWindowSlot(deadline, signal))
  claimTail = slot.then(ignore, ignore)

  const racers: Promise<() => void>[] = [slot]
  let timer: ReturnType<typeof setTimeout> | undefined
  let onAbort: (() => void) | undefined

  if (deadline) {
    racers.push(
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(deadline.error), Math.max(0, deadline.at - Date.now()))
      })
    )
  }
  if (signal) {
    racers.push(
      new Promise<never>((_resolve, reject) => {
        onAbort = () => reject(createAbortError())
        signal.addEventListener('abort', onAbort, { once: true })
      })
    )
  }

  return Promise.race(racers)
    .finally(() => {
      if (timer !== undefined) {
        clearTimeout(timer)
      }
      if (signal && onAbort) {
        signal.removeEventListener('abort', onAbort)
      }
    })
    .then((releaseHold) => {
      if (signal?.aborted) {
        releaseHold()
        throw createAbortError()
      }
      return task().finally(releaseHold)
    })
}

/**
 * @internal Test seam. Passing `0` disables pacing and cooldowns for protocol tests;
 * passing an explicit `nextMinGapMs` enforces uniform inter-claim spacing across all slots;
 * calling with no arguments restores production defaults.
 */
export function _resetWelinkCliPacingForTests(
  nextWindowMs: number = CLI_WINDOW_MS,
  nextMinGapMs?: number,
  nextCooldownBaseMs: number = nextWindowMs === 0 ? 0 : RATE_LIMIT_BASE_COOLDOWN_MS,
  nextCooldownJitterMs: number = nextWindowMs === 0 ? 0 : RATE_LIMIT_JITTER_MS
): void {
  windowStarts.length = 0
  windowMs = nextWindowMs
  const explicitGap = nextMinGapMs !== undefined
  minGapMs = explicitGap ? nextMinGapMs : nextWindowMs === 0 ? 0 : CLI_MIN_GAP_MS
  burstFreeSlots = explicitGap || nextWindowMs === 0 ? 0 : CLI_BURST_FREE_SLOTS
  inFlightCapMs = explicitGap || nextWindowMs === 0 ? 0 : CLI_MAX_IN_FLIGHT_HOLD_MS
  lastClaimAt = -Infinity
  activeInFlight = null
  cooldownBaseMs = nextCooldownBaseMs
  cooldownJitterMs = nextCooldownJitterMs
  consecutiveRateLimits = 0
  cooldownUntil = 0
  claimTail = Promise.resolve()
}
