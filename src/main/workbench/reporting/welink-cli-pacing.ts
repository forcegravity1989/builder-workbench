// Why this module: the WeLink gateway rate-limits by counting requests inside a
// rolling window, it does not punish concurrency — so serializing our calls is
// not enough. A fully serialized cold directory read still packs five requests
// into four seconds and the gateway rejects the fifth (#854). This owns the
// shared budget that keeps every paced welink-cli caller under the measured
// ceiling, no matter which feature issued it.
//
// Measured from recorded `workbench.welink.cli` spans: every 429 landed on a
// request that already had four others inside the preceding five seconds, while
// bursts that stayed at three or fewer passed intact even when they held six
// commands. `onebox folder-list`, `onebox file-download` and
// `im query-group-member` were rejected alike, so the budget is shared across
// the WeLink open-API gateway rather than per command. #854 measured the same
// ceiling independently on another machine ("replaying six calls at the app's
// own rhythm: the fifth is reliably 429") and ruled out a per-minute quota
// ("a single command 20 times a minute never triggers").
//
// Scope — what is NOT behind this budget, deliberately:
//   * `auth status`. It reads the local token and reports its expiry rather
//     than calling the gateway: eight back-to-back invocations all exited 0
//     with no 429, where any gateway call would have been rejected on the
//     fifth. So the preflight path (bw-cli-auth-status.ts) may keep spawning it
//     directly, and `queryCurrentMemberId` paying a slot for it is harmless but
//     not required by the limiter.
//   * The OneBox HTTP group-space client. Different host
//     (`onebox.huawei.com`) and different credentials (W3 SSO cookie + CSRF)
//     than the CLI's `*.inner.welink.huawei.com` / `clouddrive-kwe.huawei.com`,
//     so there is no evidence it shares this limiter. It has its own bounded
//     429 backoff; sharing this budget would only slow it down on a guess.
//   * welink-cli run by a managed agent session in a terminal, which this
//     process can neither see nor pace.

/**
 * Measured window (5s) plus margin for spawn latency. A slot is claimed before
 * the request reaches the gateway, and under WSL that gap is hundreds of ms, so
 * counting from the claim alone would let the local window expire before the
 * gateway's and admit a fifth request early.
 */
const CLI_WINDOW_MS = 5_500
/** Requests accepted inside one window; the gateway rejects the next one. */
const CLI_WINDOW_BUDGET = 4

type RetryDeadline = { at: number; error: unknown }

const windowStarts: number[] = []
let windowMs = CLI_WINDOW_MS
let claimTail: Promise<void> = Promise.resolve()

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function ignore(): void {
  // The tail must never reject, or every later claim would fail with it.
}

/** Block until this call may be one of the window's `CLI_WINDOW_BUDGET` requests. */
async function claimWindowSlot(deadline?: RetryDeadline): Promise<void> {
  for (;;) {
    const now = Date.now()
    if (deadline && now >= deadline.at) {
      throw deadline.error
    }
    while (windowStarts.length > 0 && now - windowStarts[0] >= windowMs) {
      windowStarts.shift()
    }
    if (windowStarts.length < CLI_WINDOW_BUDGET) {
      windowStarts.push(now)
      return
    }
    // The oldest start is still inside the window; resume just after it leaves.
    const slotWait = windowMs - (now - windowStarts[0]) + 1
    await sleep(deadline ? Math.min(slotWait, deadline.at - now) : slotWait)
  }
}

/**
 * Claim a window slot for one welink-cli invocation, then run it.
 *
 * Only the CLAIM is serialized, not the command. The gateway counts requests
 * and does not care about concurrency — the pre-fix bursts ran three commands
 * at once and all three passed — so holding the queue for the duration of a
 * command would let one slow call freeze every other welink-cli feature for no
 * gain. A feedback upload is allowed 90s (`WELINK_UPLOAD_TIMEOUT_MS`); under the
 * old shape that would have wedged the team-settings dialog behind it for the
 * full 90 seconds. Claims stay serialized, which is what the budget needs: two
 * callers can never both take the window's last slot.
 *
 * Consequence, stated plainly: in-flight commands are bounded only by the claim
 * rate (4 per 5.5s), not by a concurrency cap. In practice the callers are a
 * deduplicated directory read, host sync, a sequential report upload loop and
 * the telemetry flush, so the queue stays shallow; a pathological pile of
 * simultaneously slow uploads would run concurrently rather than freeze.
 *
 * Only a call that would exceed the budget waits, so a read that stays inside it
 * keeps its full speed — pacing must not tax the normal path it is protecting.
 */
export function runPacedWelinkTask<T>(
  task: () => Promise<T>,
  deadline?: RetryDeadline
): Promise<T> {
  const slot = claimTail.then(() => claimWindowSlot(deadline))
  claimTail = slot.then(ignore, ignore)
  if (!deadline) {
    return slot.then(task)
  }
  // A retry can expire before the FIFO reaches its claim.
  let timer: ReturnType<typeof setTimeout> | undefined
  const expiry = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(deadline.error), deadline.at - Date.now())
  })
  return Promise.race([slot, expiry])
    .finally(() => clearTimeout(timer))
    .then(task)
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
