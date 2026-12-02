// Why this module: OneBox's rate limiter counts requests inside a rolling
// window, it does not punish concurrency — so serializing our calls is not
// enough. A fully serialized cold directory read still packs five requests into
// four seconds and the gateway rejects the fifth (#854). This owns the shared
// budget that keeps every welink-cli caller under the measured ceiling, no
// matter which feature issued it.
//
// Measured from recorded `workbench.welink.cli` spans: every 429 landed on a
// request that already had four others inside the preceding five seconds, while
// bursts that stayed at three or fewer passed intact even when they held six
// commands. `onebox folder-list` and `im query-group-member` were rejected
// alike, so the budget is account-wide and one queue covers all of them.

/** Rolling window the gateway counts requests in. */
const CLI_WINDOW_MS = 5_000
/** Requests accepted inside one window; the gateway rejects the next one. */
const CLI_WINDOW_BUDGET = 4

const windowStarts: number[] = []
let windowMs = CLI_WINDOW_MS
let queueTail: Promise<void> = Promise.resolve()

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** Block until this call may be one of the window's `CLI_WINDOW_BUDGET` requests. */
async function claimWindowSlot(): Promise<void> {
  for (;;) {
    const now = Date.now()
    while (windowStarts.length > 0 && now - windowStarts[0] >= windowMs) {
      windowStarts.shift()
    }
    if (windowStarts.length < CLI_WINDOW_BUDGET) {
      windowStarts.push(now)
      return
    }
    // The oldest start is still inside the window; resume just after it leaves.
    await sleep(windowMs - (now - windowStarts[0]) + 1)
  }
}

/**
 * Run one welink-cli invocation behind the shared queue and window budget.
 *
 * Only a call that would exceed the budget waits, so a read that stays inside it
 * keeps its full speed — pacing must not tax the normal path it is protecting.
 * The claim happens inside the queue, which records starts in dispatch order and
 * stops two callers from both taking the window's last slot.
 */
export function runPacedWelinkTask<T>(task: () => Promise<T>): Promise<T> {
  const result = queueTail.then(() => claimWindowSlot().then(task))
  // The tail must never reject, or every later call would fail with it.
  queueTail = result.then(
    () => undefined,
    () => undefined
  )
  return result
}

/**
 * @internal Test seam. The window is module state that outlives a single case,
 * and a mocked CLI never reaches the gateway: protocol tests pass 0 to pace
 * nothing, and calling with no argument restores the measured production value.
 */
export function _resetWelinkCliPacingForTests(nextWindowMs: number = CLI_WINDOW_MS): void {
  windowStarts.length = 0
  windowMs = nextWindowMs
}
