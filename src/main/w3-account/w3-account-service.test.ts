// Why: the periodic re-bridge is a scheduling decision that cannot be exercised
// against a real shell — the cadence is 25 minutes — so the service's injected
// clock and scheduler are driven by virtual time here. These cases guard the
// three things that are easy to get subtly wrong: renewing ahead of expiry
// without turning into visible churn, an explicit sign-out actually surviving a
// restart, and frequent status checks not postponing the deadline forever.
import { expect, it } from 'vitest'
import type { W3AccountStatus } from '../../shared/w3-account'
import type { W3AccountConfigResult } from './w3-account-config'
import type { W3FetchInit, W3FetchResponse } from './w3-account-identity'
import { W3AccountService, type W3Scheduler } from './w3-account-service'

const CONFIG: W3AccountConfigResult = {
  configured: true,
  loginUrl: 'https://w3.huawei.com/next/indexa.html',
  accountApiUrl: 'https://w3.huawei.com/account',
  loginTimeoutMs: 120_000,
  loginOrigin: 'https://w3.huawei.com',
  accountApiOrigin: 'https://w3.huawei.com',
  shortcutUrl: 'https://w3.huawei.com/next/index_zh.html',
  shortcutHost: 'w3.huawei.com'
}

const PROFILE = 'orca-profile-1'
const PARTITION = 'persist:w3-account'
const REFRESH_MS = 25 * 60_000

/** Drain the microtask queue the service's chained awaits settle on. */
function flush(): Promise<void> {
  return new Promise((resolve) => {
    setImmediate(() => setImmediate(resolve))
  })
}

type Harness = {
  service: W3AccountService
  advance: (ms: number) => Promise<void>
  broadcasts: W3AccountStatus[]
  bridgeCalls: () => number
  suppressed: Set<string>
  expire: () => void
  renew: () => void
}

/** `shared` lets a second harness model an app restart over the same persisted state. */
function createHarness(shared?: { suppressed: Set<string> }): Harness {
  const clock = { now: 0 }
  const timers = new Map<number, { fn: () => void; at: number }>()
  let nextTimerId = 1
  const scheduler: W3Scheduler = {
    setTimer: (fn, ms) => {
      const id = nextTimerId++
      timers.set(id, { fn, at: clock.now + ms })
      return id
    },
    clearTimer: (handle) => {
      timers.delete(handle as number)
    }
  }
  const advance = async (ms: number): Promise<void> => {
    const target = clock.now + ms
    for (;;) {
      const due = [...timers.entries()]
        .filter(([, timer]) => timer.at <= target)
        .sort((a, b) => a[1].at - b[1].at)[0]
      if (!due) {
        break
      }
      timers.delete(due[0])
      clock.now = Math.max(clock.now, due[1].at)
      due[1].fn()
      await flush()
    }
    clock.now = target
    await flush()
  }

  const suppressed = shared?.suppressed ?? new Set<string>()
  let sessionValid = true
  let bridgeCount = 0
  const broadcasts: W3AccountStatus[] = []

  const fetchImpl = async (
    _partition: string,
    url: string,
    _init: W3FetchInit
  ): Promise<W3FetchResponse> =>
    sessionValid
      ? {
          status: 200,
          url,
          text: async () => JSON.stringify({ employeeNumber: '30039791', displayName: ['cn=张三'] })
        }
      : { status: 421, url, text: async () => 'No login user found.' }

  const service = new W3AccountService({
    getConfig: () => CONFIG,
    getActiveProfileId: () => PROFILE,
    ensureSessionProfile: async () => ({ profileId: 'w3-session', partition: PARTITION }),
    fetch: fetchImpl,
    clearDedicatedStorage: async () => {},
    openLoginWindow: () => ({ isWindowClosed: () => false, closeWindow: () => {} }),
    syncSession: async () => {
      bridgeCount += 1
      return { ok: true, imported: 3, failed: 0 }
    },
    broadcast: (status) => {
      broadcasts.push(status)
    },
    isAutoBridgeSuppressed: (orcaProfileId) => suppressed.has(orcaProfileId),
    setAutoBridgeSuppressed: (orcaProfileId, value) => {
      if (value) {
        suppressed.add(orcaProfileId)
      } else {
        suppressed.delete(orcaProfileId)
      }
    },
    now: () => clock.now,
    scheduler,
    refreshIntervalMs: REFRESH_MS
  })

  return {
    service,
    advance,
    broadcasts,
    bridgeCalls: () => bridgeCount,
    suppressed,
    expire: () => {
      sessionValid = false
    },
    renew: () => {
      sessionValid = true
    }
  }
}

it('re-bridges ahead of expiry and stays silent when nothing changed', async () => {
  const harness = createHarness()
  expect((await harness.service.getStatus()).state).toBe('signed-in')
  expect(harness.bridgeCalls()).toBe(0)
  harness.broadcasts.length = 0

  await harness.advance(REFRESH_MS)

  expect(harness.bridgeCalls()).toBe(1)
  // A renewal that confirms the same signed-in state must not re-broadcast:
  // the renderer drops the team group-list cache on every status change.
  expect(harness.broadcasts).toEqual([])

  await harness.advance(REFRESH_MS)
  expect(harness.bridgeCalls()).toBe(2)
})

it('reports signed-out when a renewal can no longer confirm the session', async () => {
  const harness = createHarness()
  await harness.service.getStatus()
  harness.broadcasts.length = 0
  harness.expire()

  await harness.advance(REFRESH_MS)

  expect(harness.bridgeCalls()).toBe(1)
  // Honest state, not a failure toast: the pane shows its normal recovery entry.
  expect(harness.broadcasts).toEqual([{ state: 'signed-out' }])
})

it('keeps an explicit sign-out across a restart instead of re-bridging it away', async () => {
  const persisted = { suppressed: new Set<string>() }
  const beforeRestart = createHarness(persisted)
  await beforeRestart.service.getStatus()
  expect((await beforeRestart.service.signOut()).state).toBe('signed-out')
  expect(persisted.suppressed.has(PROFILE)).toBe(true)

  const afterRestart = createHarness(persisted)
  const status = await afterRestart.service.autoBridgeOnStartup()

  expect(status).toEqual({ state: 'signed-out' })
  expect(afterRestart.bridgeCalls()).toBe(0)
  await afterRestart.advance(REFRESH_MS * 2)
  expect(afterRestart.bridgeCalls()).toBe(0)
})

it('lifts the sign-out suppression when the user asks to sign in again', async () => {
  const persisted = { suppressed: new Set<string>() }
  const harness = createHarness(persisted)
  await harness.service.getStatus()
  await harness.service.signOut()
  expect(persisted.suppressed.has(PROFILE)).toBe(true)

  harness.renew()
  const status = await harness.service.syncFromSystemBrowser()

  expect(persisted.suppressed.has(PROFILE)).toBe(false)
  expect(status.state).toBe('sync-pending')
})

it('does not let frequent status checks postpone the renewal deadline', async () => {
  const harness = createHarness()
  await harness.service.getStatus()

  // Every OneBox group listing resolves the W3 partition through getStatus();
  // re-arming on each confirmation would push the deadline out forever.
  await harness.advance(REFRESH_MS - 1000)
  expect((await harness.service.getStatus()).state).toBe('signed-in')
  await harness.advance(1000)

  expect(harness.bridgeCalls()).toBe(1)
})
