import { expect, it } from 'vitest'
import type { W3AccountStatus } from '../../shared/w3-account'
import type { W3AccountConfigResult } from './w3-account-config'
import type { W3Scheduler } from './w3-account-deps'
import type { W3FetchInit, W3FetchResponse } from './w3-account-identity'
import { canRetryLink } from './w3-account-link-retry'
import { W3AccountService } from './w3-account-service'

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
  setUnavailable: (unavailable: boolean) => void
  holdBridge: (pending: Promise<void>) => void
  holdNextIdentity: (pending: Promise<void>) => void
  switchProfile: () => void
  setDisplayName: (value: string) => void
  storageClears: () => number
  rolledBackAttempts: () => number
}

/** `shared` lets a second harness model an app restart over the same persisted state. */
function createHarness(shared?: { suppressed: Set<string>; failWrite?: () => boolean }): Harness {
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
  let activeProfile = PROFILE
  let displayName = '张三'
  let sessionValid = true
  let bridgeCount = 0
  let unavailable = false
  let pendingBridge: Promise<void> | undefined
  let pendingIdentity: Promise<void> | undefined
  let clearCount = 0
  let rollbackCount = 0
  const broadcasts: W3AccountStatus[] = []

  const fetchImpl = async (
    _partition: string,
    url: string,
    _init: W3FetchInit
  ): Promise<W3FetchResponse> => {
    if (unavailable) {
      return { status: 0, networkError: true, url, text: async () => '' }
    }
    if (!sessionValid) {
      return { status: 421, url, text: () => new Promise<string>(() => {}) }
    }
    const gate = pendingIdentity
    pendingIdentity = undefined
    await gate
    return {
      status: 200,
      url,
      text: async () =>
        JSON.stringify({ employeeNumber: '30039791', displayName: [`cn=${displayName}`] })
    }
  }

  const service = new W3AccountService({
    getConfig: () => CONFIG,
    getActiveProfileId: () => activeProfile,
    getAttributionProfileId: () => activeProfile,
    ensureSessionProfile: async () => ({ profileId: 'w3-session', partition: PARTITION }),
    fetch: fetchImpl,
    clearDedicatedStorage: async () => {
      clearCount += 1
      sessionValid = false
    },
    openLoginWindow: () => ({ isWindowClosed: () => false, closeWindow: () => {} }),
    syncSession: async (_partition, _signal, trackAttempt) => {
      bridgeCount += 1
      await pendingBridge
      return {
        ok: true,
        imported: 3,
        failed: 0,
        rollback: trackAttempt
          ? async () => {
              rollbackCount += 1
              sessionValid = false
            }
          : undefined
      }
    },
    broadcast: (status) => {
      broadcasts.push(status)
    },
    isAutoBridgeSuppressed: (orcaProfileId) => suppressed.has(orcaProfileId),
    setAutoBridgeSuppressed: (orcaProfileId, value) => {
      if (shared?.failWrite?.()) {
        throw new Error('session state is not writable')
      }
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
    holdNextIdentity: (pending) => {
      pendingIdentity = pending
    },
    switchProfile: () => {
      activeProfile = 'orca-profile-2'
    },
    setDisplayName: (value) => {
      displayName = value
    },
    storageClears: () => clearCount,
    rolledBackAttempts: () => rollbackCount,
    holdBridge: (pending) => {
      pendingBridge = pending
    },
    setUnavailable: (value) => {
      unavailable = value
    },
    suppressed,
    expire: () => {
      sessionValid = false
    },
    renew: () => {
      sessionValid = true
    }
  }
}

it('distinguishes an unconfirmed session from sign-out when Settings reads W3', async () => {
  const harness = createHarness()
  expect((await harness.service.getStatus('settings')).state).toBe('signed-in')
  harness.setUnavailable(true)
  expect(await harness.service.getStatus('settings')).toEqual({ state: 'unavailable' })
  expect(await harness.service.getStatus(true)).toEqual({ state: 'signed-out' })
  harness.setUnavailable(false)
  harness.expire()
  expect(await harness.service.getStatus('settings')).toEqual({ state: 'signed-out' })
})

it('preserves verified W3 and discards an unconfirmed bridge cancelled by the linked login', async () => {
  const harness = createHarness()
  const run = new AbortController()
  expect((await harness.service.confirmForAccountLink(run.signal)).state).toBe('signed-in')
  expect(harness.bridgeCalls()).toBe(0)

  harness.expire()
  const bridge = Promise.withResolvers<void>()
  harness.holdBridge(bridge.promise)
  const pending = harness.service.confirmForAccountLink(run.signal)
  await flush()
  expect(harness.bridgeCalls()).toBe(1)
  harness.renew()
  run.abort()
  bridge.resolve()

  expect((await pending).state).toBe('unavailable')
  expect(harness.rolledBackAttempts()).toBe(1)
  expect(harness.storageClears()).toBe(0)
  expect((await harness.service.getStatus('settings')).state).toBe('signed-out')
  expect(harness.broadcasts.map(({ state }) => state)).toEqual(['sync-pending', 'failed'])
})

it('cancels a linked bridge while W3 identity confirmation is still pending', async () => {
  const harness = createHarness()
  harness.setUnavailable(true)
  const bridge = Promise.withResolvers<void>()
  const identity = Promise.withResolvers<void>()
  harness.holdBridge(bridge.promise)
  const run = new AbortController()
  const pending = harness.service.confirmForAccountLink(run.signal)

  await flush()
  expect(harness.bridgeCalls()).toBe(1)
  harness.setUnavailable(false)
  harness.renew()
  harness.holdNextIdentity(identity.promise)
  bridge.resolve()
  await flush()

  run.abort()
  expect(await pending).toEqual({ state: 'unavailable' })
  await flush()
  expect(harness.rolledBackAttempts()).toBe(1)

  identity.resolve()
  await flush()
})

it('does not keep linked cancellation waiting on an unrelated W3 bridge', async () => {
  const harness = createHarness()
  const bridge = Promise.withResolvers<void>()
  harness.holdBridge(bridge.promise)

  expect((await harness.service.syncFromSystemBrowser()).state).toBe('sync-pending')
  const run = new AbortController()
  const pending = harness.service.confirmForAccountLink(run.signal)
  await flush()

  run.abort()
  expect(await pending).toEqual({ state: 'unavailable' })

  bridge.resolve()
  await flush()
  expect((await harness.service.getStatus('settings')).state).toBe('signed-in')
})

it('retries the W3 bridge when one-click login starts from an unconfirmed status', async () => {
  const harness = createHarness()
  harness.setUnavailable(true)
  expect(await harness.service.getStatus('settings')).toEqual({ state: 'unavailable' })
  const attempts = harness.bridgeCalls()

  const result = await harness.service.confirmForAccountLink(new AbortController().signal)

  expect(harness.bridgeCalls()).toBe(attempts + 1)
  expect(result.state).toBe('unavailable')
})

it('keeps retry enabled for a failed W3 bridge', () => {
  expect(canRetryLink({ state: 'failed', reason: 'sync-failed' })).toBe(true)
  expect(canRetryLink({ state: 'failed', reason: 'sign-out-failed' })).toBe(false)
  expect(canRetryLink({ state: 'failed', reason: 'not-configured' })).toBe(false)
})

it('re-bridges ahead of expiry and stays silent when nothing changed', async () => {
  const harness = createHarness()
  expect((await harness.service.getStatus()).state).toBe('signed-in')
  expect(harness.service.getSignedInDisplayName()).toBe('张三')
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

it('publishes confirmed loss and recovery once and ignores a temporary account API failure', async () => {
  const harness = createHarness()
  await harness.service.getStatus()
  expect(await harness.service.autoBridgeOnStartup(false)).toBeNull()

  harness.setUnavailable(true)
  await harness.advance(REFRESH_MS)
  expect(harness.broadcasts).toEqual([])

  expect((await harness.service.getStatus(true)).state).toBe('signed-out')
  expect(await harness.service.autoBridgeOnStartup()).toBeNull()
  expect(harness.service.getSignedInDisplayName()).toBe('张三')
  harness.setDisplayName('李四')
  harness.setUnavailable(false)
  await harness.advance(5000)
  expect(harness.service.getSignedInDisplayName()).toBe('李四')
  await harness.advance(REFRESH_MS)
  expect(harness.broadcasts.map(({ state }) => state)).toEqual(['signed-in'])
  harness.broadcasts.length = 0

  harness.expire()
  await harness.advance(REFRESH_MS * 2)
  expect(harness.broadcasts).toEqual([{ state: 'signed-out' }])

  harness.renew()
  await harness.advance(REFRESH_MS * 2)
  expect(harness.broadcasts.map(({ state }) => state)).toEqual(['signed-out', 'signed-in'])
})

it('bounds attribution during an outage and drops it when the account or profile changes', async () => {
  const harness = createHarness()
  await harness.service.getStatus()
  harness.setUnavailable(true)
  await harness.service.getStatus()
  await harness.advance(59_000)
  await harness.service.getStatus()
  expect(harness.service.getSignedInDisplayName()).toBe('张三')
  await harness.advance(1000)
  expect(harness.service.getSignedInDisplayName()).toBeUndefined()

  harness.setUnavailable(false)
  await harness.service.getStatus()
  harness.expire()
  expect((await harness.service.getStatus()).state).toBe('signed-out')
  expect(harness.service.getSignedInDisplayName()).toBeUndefined()

  harness.renew()
  await harness.service.getStatus()
  harness.setUnavailable(true)
  await harness.service.getStatus()
  harness.switchProfile()
  expect(harness.service.getSignedInDisplayName()).toBeUndefined()
  await harness.advance(5000)
  expect(harness.service.getSignedInDisplayName()).toBeUndefined()
})

it('rejects a late successful retry after sign-out or confirmed loss', async () => {
  for (const explicit of [false, true]) {
    const harness = createHarness()
    await harness.service.getStatus()
    harness.setUnavailable(true)
    await harness.service.getStatus()
    const gate = Promise.withResolvers<void>()
    harness.holdNextIdentity(gate.promise)
    harness.setUnavailable(false)
    await harness.advance(5000)
    if (explicit) {
      await harness.service.signOut()
    } else {
      harness.expire()
      expect((await harness.service.getStatus()).state).toBe('signed-out')
    }
    expect(harness.service.getSignedInDisplayName()).toBeUndefined()
    gate.resolve()
    await flush()
    expect(harness.service.getSignedInDisplayName()).toBeUndefined()
  }
})

it('ignores an older status response after a newer check confirms sign-out', async () => {
  const harness = createHarness()
  await harness.service.getStatus()
  const gate = Promise.withResolvers<void>()
  harness.holdNextIdentity(gate.promise)
  const stale = harness.service.getStatus()
  await flush()
  harness.expire()
  expect((await harness.service.getStatus()).state).toBe('signed-out')
  gate.resolve()
  expect((await stale).state).toBe('signed-out')
  expect(harness.service.getSignedInDisplayName()).toBeUndefined()
})

it('drains an in-flight bridge before clearing storage and keeps sign-out across restart', async () => {
  const persisted = { suppressed: new Set<string>() }
  const beforeRestart = createHarness(persisted)
  await beforeRestart.service.getStatus()

  const pendingBridge = Promise.withResolvers<void>()
  beforeRestart.holdBridge(pendingBridge.promise)
  await beforeRestart.advance(REFRESH_MS)
  expect(beforeRestart.bridgeCalls()).toBe(1)

  const signingOut = beforeRestart.service.signOut()
  expect(beforeRestart.service.getSignedInDisplayName()).toBeUndefined()
  await flush()
  expect(beforeRestart.storageClears()).toBe(0)
  expect((await beforeRestart.service.getStatus()).state).toBe('signed-out')
  expect((await beforeRestart.service.autoBridgeOnStartup())?.state).toBe('signed-out')
  pendingBridge.resolve()
  expect((await signingOut).state).toBe('signed-out')
  expect(beforeRestart.storageClears()).toBe(1)
  expect(persisted.suppressed.has(PROFILE)).toBe(true)
  await beforeRestart.advance(REFRESH_MS)
  expect(beforeRestart.bridgeCalls()).toBe(1)

  const afterRestart = createHarness(persisted)
  expect(await afterRestart.service.autoBridgeOnStartup()).toEqual({ state: 'signed-out' })
  await afterRestart.advance(REFRESH_MS * 2)
  expect(afterRestart.bridgeCalls()).toBe(0)
})

it('keeps the session on a failed suppression write and allows sign-in after a successful retry', async () => {
  let failWrite = true
  const persisted = { suppressed: new Set<string>(), failWrite: () => failWrite }
  const harness = createHarness(persisted)
  await harness.service.getStatus()

  expect(await harness.service.signOut()).toEqual({ state: 'failed', reason: 'sign-out-failed' })
  expect(harness.storageClears()).toBe(0)
  expect((await harness.service.getStatus()).state).toBe('signed-in')

  failWrite = false
  await harness.service.signOut()
  expect(persisted.suppressed.has(PROFILE)).toBe(true)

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
